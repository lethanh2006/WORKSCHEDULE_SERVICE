import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import type { AttendanceRecordRepository } from '../repositories/attendance-record.repository';
import type { WorkRequestRepository } from '../repositories/work-request.repository';
import { AttendanceService } from './attendance/attendance.service';
import { WorkRequestService } from './work-request/work-request.service';

describe('Truy vấn dữ liệu nhân sự cá nhân', () => {
  const user: AuthenticatedUser = {
    _id: '507f1f77bcf86cd799439011',
    role: 'employee',
  };

  it('lọc đơn theo tháng của chính nhân viên', async () => {
    const requests = { listMine: jest.fn().mockResolvedValue([]) };
    const service = new WorkRequestService(
      requests as unknown as WorkRequestRepository,
      {} as never,
    );

    await expect(service.getMine({ month: '2026-09' }, user)).resolves.toEqual({
      success: true,
      count: 0,
      data: [],
    });

    expect(requests.listMine).toHaveBeenCalledWith({
      employeeId: user._id,
      startAt: {
        from: new Date('2026-09-01T00:00:00.000Z'),
        to: new Date('2026-10-01T00:00:00.000Z'),
      },
    });
  });

  it('lọc chấm công của chính nhân viên theo khoảng ngày và gắn thông tin nhân viên', async () => {
    const rows = [{ _id: 'attendance-1', date: new Date('2026-09-26') }];
    const attendance = { listMine: jest.fn().mockResolvedValue(rows) };
    const service = new AttendanceService(
      {} as never,
      attendance as unknown as AttendanceRecordRepository,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.getMine({ from: '2026-09-01', to: '2026-09-30' }, user),
    ).resolves.toEqual({
      success: true,
      count: 1,
      data: [{ ...rows[0], employee: user }],
    });

    expect(attendance.listMine).toHaveBeenCalledWith(user._id, {
      from: new Date('2026-09-01'),
      to: new Date('2026-09-30'),
    });
  });
});
