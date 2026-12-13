import { Injectable } from '@nestjs/common';
import {
  BookingStatus,
  PaymentStatus,
  Prisma,
  RoomStatus,
  ServiceCategory,
  ServiceItemStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  businessDateString,
  businessDayStart,
} from '../common/utils/business-time.util';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Số dòng tối đa của bảng "Dịch vụ phổ biến" và "Hiệu suất nhân viên" */
const TOP_LIMIT = 5;

/** Các bước vận hành, không phải dịch vụ khách chọn mua nên không đưa vào thống kê */
const OPERATIONAL_CATEGORIES: ServiceCategory[] = [
  ServiceCategory.CHECK_IN,
  ServiceCategory.CHECK_OUT,
  ServiceCategory.ASSIGN_ROOM,
];

/** Đơn không diễn ra: không tính vào lượt đặt, số ca hay doanh thu */
const VOID_STATUSES: BookingStatus[] = [
  BookingStatus.CANCELLED,
  BookingStatus.NO_SHOW,
];

/** Khoảng thời gian nửa mở [gte, lt) */
interface DateRange {
  gte: Date;
  lt: Date;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Số liệu tổng quan cho trang Dashboard của ADMIN.
   * "Hôm nay" và "tháng này" đều tính theo giờ cửa hàng (UTC+7).
   */
  async getStats(now: Date = new Date()) {
    const date = businessDateString(now);
    const todayStart = businessDayStart(date);
    const today: DateRange = {
      gte: todayStart,
      lt: new Date(todayStart.getTime() + DAY_MS),
    };
    const sameDayLastWeek: DateRange = {
      gte: new Date(today.gte.getTime() - 7 * DAY_MS),
      lt: new Date(today.lt.getTime() - 7 * DAY_MS),
    };
    const thisMonth = this.getMonthRange(date);

    const [
      bookingsToday,
      bookingsLastWeek,
      revenueToday,
      revenueThisMonth,
      rooms,
      completedToday,
      activeBookings,
      popularServices,
      staffPerformance,
    ] = await Promise.all([
      this.countBookings(today),
      this.countBookings(sameDayLastWeek),
      this.sumRevenue(today),
      this.sumRevenue(thisMonth),
      this.getRoomStats(),
      this.prisma.bookingService.count({
        where: this.completedServiceWhere(today),
      }),
      this.prisma.booking.count({
        where: {
          isDelete: false,
          status: { in: [BookingStatus.CHECKED_IN, BookingStatus.IN_PROGRESS] },
        },
      }),
      this.getPopularServices(thisMonth),
      this.getStaffPerformance(thisMonth),
    ]);

    return {
      date,
      bookings: {
        today: bookingsToday,
        sameDayLastWeek: bookingsLastWeek,
        // null khi tuần trước không có đơn nào (không chia được cho 0)
        changePercent:
          bookingsLastWeek > 0
            ? Math.round(
                ((bookingsToday - bookingsLastWeek) / bookingsLastWeek) * 100,
              )
            : null,
      },
      revenue: { today: revenueToday, thisMonth: revenueThisMonth },
      rooms,
      services: { completedToday, activeBookings },
      popularServices,
      staffPerformance,
    };
  }

  /** Từ ngày 1 của tháng chứa `date` đến trước ngày 1 tháng sau */
  private getMonthRange(date: string): DateRange {
    const [year, month] = date.split('-').map(Number);
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = String(month === 12 ? 1 : month + 1).padStart(2, '0');

    return {
      gte: businessDayStart(`${date.slice(0, 7)}-01`),
      lt: businessDayStart(`${nextYear}-${nextMonth}-01`),
    };
  }

  /** Số đơn có lịch hẹn nhận thú cưng trong khoảng */
  private countBookings(range: DateRange) {
    return this.prisma.booking.count({
      where: {
        isDelete: false,
        status: { notIn: VOID_STATUSES },
        expectedCheckInDate: range,
      },
    });
  }

  /**
   * Doanh thu = tổng `totalAmount` của các đơn COMPLETED, tính vào ngày trả thú cưng
   * (actualEndTime của bước CHECK_OUT, ghi cùng lúc chốt tiền ở updateStatus).
   *
   * Không dựa vào paidAt / paymentStatus = PAID vì chưa endpoint nào ghi các cột đó.
   * Khi có module thanh toán thì đổi điều kiện ở đây.
   */
  private async sumRevenue(range: DateRange): Promise<number> {
    const result = await this.prisma.booking.aggregate({
      where: {
        isDelete: false,
        status: BookingStatus.COMPLETED,
        paymentStatus: { not: PaymentStatus.REFUNDED },
        bookingServices: {
          some: {
            service: { category: ServiceCategory.CHECK_OUT },
            actualEndTime: range,
          },
        },
      },
      _sum: { totalAmount: true },
    });

    return result._sum.totalAmount ?? 0;
  }

  /** Phòng đang bảo trì không nhận được khách nên không nằm trong mẫu số công suất */
  private async getRoomStats() {
    const groups = await this.prisma.boardingRoom.groupBy({
      by: ['status'],
      where: { isDelete: false },
      _count: { _all: true },
    });
    const countOf = (status: RoomStatus) =>
      groups.find((g) => g.status === status)?._count._all ?? 0;

    const occupied = countOf(RoomStatus.OCCUPIED);
    const total = occupied + countOf(RoomStatus.AVAILABLE);

    return {
      total,
      occupied,
      maintenance: countOf(RoomStatus.MAINTENANCE),
      occupancyRate: total > 0 ? Math.round((occupied / total) * 100) : 0,
    };
  }

  /** Dịch vụ đã làm xong trong khoảng, bỏ các bước vận hành và đơn đã hủy */
  private completedServiceWhere(
    range: DateRange,
  ): Prisma.BookingServiceWhereInput {
    return {
      status: ServiceItemStatus.COMPLETED,
      actualEndTime: range,
      service: { category: { notIn: OPERATIONAL_CATEGORIES } },
      booking: { isDelete: false, status: { notIn: VOID_STATUSES } },
    };
  }

  /** Dịch vụ được đặt nhiều nhất, theo ngày hẹn của đơn */
  private async getPopularServices(range: DateRange) {
    const groups = await this.prisma.bookingService.groupBy({
      by: ['serviceId'],
      where: {
        service: { category: { notIn: OPERATIONAL_CATEGORIES } },
        booking: {
          isDelete: false,
          status: { notIn: VOID_STATUSES },
          expectedCheckInDate: range,
        },
      },
      _count: { _all: true },
    });

    // Phần trăm tính trên TẤT CẢ lượt đặt, không chỉ trên nhóm top
    const total = groups.reduce((sum, g) => sum + g._count._all, 0);
    const top = groups
      .sort((a, b) => b._count._all - a._count._all || a.serviceId - b.serviceId)
      .slice(0, TOP_LIMIT);

    const services = await this.prisma.service.findMany({
      where: { id: { in: top.map((g) => g.serviceId) } },
      select: { id: true, name: true },
    });
    const nameById = new Map(services.map((s) => [s.id, s.name]));

    return top.map((g) => ({
      serviceId: g.serviceId,
      name: nameById.get(g.serviceId) ?? `Dịch vụ #${g.serviceId}`,
      count: g._count._all,
      percent: Math.round((g._count._all / total) * 100),
    }));
  }

  /**
   * Nhân viên có giá trị dịch vụ đã làm cao nhất.
   * `revenue` là tổng giá các dịch vụ do nhân viên đó hoàn thành, KHÔNG gồm tiền phòng.
   */
  private async getStaffPerformance(range: DateRange) {
    const groups = await this.prisma.bookingService.groupBy({
      by: ['staffId'],
      where: { ...this.completedServiceWhere(range), staffId: { not: null } },
      _count: { _all: true },
      _sum: { price: true },
    });

    const top = groups
      .map((g) => ({
        staffId: g.staffId!,
        completedServices: g._count._all,
        revenue: g._sum.price ?? 0,
      }))
      .sort(
        (a, b) =>
          b.revenue - a.revenue ||
          b.completedServices - a.completedServices ||
          a.staffId - b.staffId,
      )
      .slice(0, TOP_LIMIT);

    const staffs = await this.prisma.user.findMany({
      where: { id: { in: top.map((s) => s.staffId) } },
      select: { id: true, fullName: true },
    });
    const nameById = new Map(staffs.map((s) => [s.id, s.fullName]));

    return top.map((s) => ({
      ...s,
      fullName: nameById.get(s.staffId) ?? `Nhân viên #${s.staffId}`,
    }));
  }
}
