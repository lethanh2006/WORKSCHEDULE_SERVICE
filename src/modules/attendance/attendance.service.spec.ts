import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { AttendanceRecordRepository } from '../../repositories/attendance-record.repository';
import type { QrTokenRepository } from '../../repositories/qr-token.repository';
import type { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import type { ScheduleRequestRepository } from '../../repositories/schedule-request.repository';
import type { UserClientService } from '../user-client/user-client.service';
import { AttendanceService } from './attendance.service';

describe('AttendanceService - QR dùng chung theo từng nhân viên', () => {
  const user: AuthenticatedUser = {
    _id: '507f1f77bcf86cd799439011',
    role: 'employee',
  };
  const tokenId = '507f1f77bcf86cd799439012';
  const requestId = '507f1f77bcf86cd799439013';

  function createService(options?: {
    office?: object | null;
    record?: object | null;
    write?: object | null;
    writeError?: unknown;
  }) {
    const candidate = { _id: tokenId, token: 'valid-token' };
    const tokens = {
      findValid: jest.fn().mockResolvedValue(candidate),
    };
    const createdRecord = {
      _id: 'attendance-id',
      check_in_token_id: tokenId,
    };
    const writeResult =
      options?.write === undefined ? createdRecord : options.write;
    const attendance = {
      findQrRecord: jest.fn().mockResolvedValue(options?.record ?? null),
      checkIn: options?.writeError
        ? jest
            .fn()
            .mockRejectedValueOnce(options.writeError)
            .mockResolvedValueOnce(writeResult)
        : jest.fn().mockResolvedValue(writeResult),
      checkOut: jest.fn().mockResolvedValue({ _id: 'attendance-id' }),
    };
    const entries = {
      findOfficeEntry: jest
        .fn()
        .mockResolvedValue(options?.office === undefined ? {} : options.office),
    };
    const requests = {
      approvedIdsOf: jest.fn().mockResolvedValue([requestId]),
    };
    const service = new AttendanceService(
      tokens as unknown as QrTokenRepository,
      attendance as unknown as AttendanceRecordRepository,
      entries as unknown as ScheduleEntryRepository,
      requests as unknown as ScheduleRequestRepository,
      {} as UserClientService,
    );

    return {
      service,
      tokens,
      attendance,
      entries,
      requests,
      candidate,
      createdRecord,
    };
  }

  it('không ghi chấm công khi nhân viên không có lịch văn phòng được duyệt', async () => {
    const { service, tokens, attendance } = createService({ office: null });

    await expect(
      service.scan({ token: 'valid-token' }, user),
    ).rejects.toMatchObject({ status: 400 });
    expect(tokens.findValid).toHaveBeenCalledTimes(1);
    expect(attendance.findQrRecord).not.toHaveBeenCalled();
  });

  it('không ghi thêm khi nhân viên đã check-out', async () => {
    const { service, tokens, attendance } = createService({
      record: { check_out_at: new Date() },
    });

    await expect(
      service.scan({ token: 'valid-token' }, user),
    ).rejects.toMatchObject({ status: 400 });
    expect(tokens.findValid).toHaveBeenCalledTimes(1);
    expect(attendance.checkIn).not.toHaveBeenCalled();
    expect(attendance.checkOut).not.toHaveBeenCalled();
  });

  it('tra lịch văn phòng theo các đơn đã duyệt của chính nhân viên rồi mới check-in', async () => {
    const { service, tokens, attendance, entries, requests, candidate } =
      createService();

    await expect(service.scan({ token: 'valid-token' }, user)).resolves.toEqual(
      {
        success: true,
        message: 'Check-in thành công',
        data: { _id: 'attendance-id', check_in_token_id: tokenId },
      },
    );

    expect(tokens.findValid).toHaveBeenCalledWith(
      'valid-token',
      expect.any(Date),
      expect.any(Date),
    );
    expect(requests.approvedIdsOf).toHaveBeenCalledWith(user._id);
    expect(entries.findOfficeEntry).toHaveBeenCalledWith(
      [requestId],
      expect.any(Date),
    );
    expect(attendance.checkIn).toHaveBeenCalledWith(
      user._id,
      expect.any(Date),
      candidate._id,
      expect.any(Date),
    );
    expect(entries.findOfficeEntry.mock.invocationCallOrder[0]).toBeLessThan(
      attendance.checkIn.mock.invocationCallOrder[0],
    );
    expect(attendance.findQrRecord.mock.invocationCallOrder[0]).toBeLessThan(
      attendance.checkIn.mock.invocationCallOrder[0],
    );
  });

  it('cho hai nhân viên dùng chung một token để check-in', async () => {
    const { service, tokens, attendance } = createService();
    const anotherUser: AuthenticatedUser = {
      _id: '507f1f77bcf86cd799439099',
      role: 'employee',
    };

    await expect(service.scan({ token: 'valid-token' }, user)).resolves.toEqual(
      expect.objectContaining({ success: true }),
    );
    await expect(
      service.scan({ token: 'valid-token' }, anotherUser),
    ).resolves.toEqual(expect.objectContaining({ success: true }));

    expect(tokens.findValid).toHaveBeenCalledTimes(2);
    expect(attendance.checkIn).toHaveBeenNthCalledWith(
      2,
      anotherUser._id,
      expect.any(Date),
      tokenId,
      expect.any(Date),
    );
  });

  it('check-out khi đã check-in bằng mã khác', async () => {
    const { service, attendance } = createService({
      record: {
        _id: 'attendance-id',
        check_in_at: new Date(),
        check_in_token_id: '507f1f77bcf86cd799439fff',
      },
    });

    await expect(service.scan({ token: 'valid-token' }, user)).resolves.toEqual(
      expect.objectContaining({ message: 'Check-out thành công' }),
    );
    expect(attendance.checkOut).toHaveBeenCalledWith(
      'attendance-id',
      tokenId,
      expect.any(Date),
    );
  });

  it('không cho một nhân viên dùng lại cùng token để check-out', async () => {
    const { service, attendance } = createService({
      record: {
        _id: 'attendance-id',
        check_in_at: new Date(),
        check_in_token_id: tokenId,
      },
    });

    await expect(
      service.scan({ token: 'valid-token' }, user),
    ).rejects.toMatchObject({ status: 400 });
    expect(attendance.checkOut).not.toHaveBeenCalled();
  });

  it('lỗi ghi chấm công không làm mất token và có thể thử lại', async () => {
    const { service, tokens, attendance } = createService({
      writeError: new Error('db error'),
    });

    await expect(
      service.scan({ token: 'valid-token' }, user),
    ).rejects.toMatchObject({ status: 500 });
    await expect(service.scan({ token: 'valid-token' }, user)).resolves.toEqual(
      expect.objectContaining({ success: true }),
    );

    expect(tokens.findValid).toHaveBeenCalledTimes(2);
    expect(attendance.checkIn).toHaveBeenCalledTimes(2);
  });

  it('trả lỗi nghiệp vụ khi hai request check-in cạnh tranh', async () => {
    // Repository trả null khi bản ghi QR của ngày đã được request khác tạo trước.
    const { service, attendance } = createService({ write: null });

    await expect(
      service.scan({ token: 'valid-token' }, user),
    ).rejects.toMatchObject({ status: 400 });
    expect(attendance.checkIn).toHaveBeenCalledTimes(1);
  });
});
