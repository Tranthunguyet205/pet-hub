import { Injectable } from '@nestjs/common';
import { BookingStatus, Prisma, RoomStatus, ServiceItemStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { businessDateString, businessDayStart } from '../common/utils/business-time.util';
import {
  DateRange,
  OPERATIONAL_CATEGORIES,
  VOID_STATUSES,
  revenueBookingWhere,
} from '../common/utils/revenue.util';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Số dòng tối đa của bảng "Dịch vụ phổ biến" và "Hiệu suất nhân viên" */
const TOP_LIMIT = 5;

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
      reviews,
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
      this.getReviewStats(thisMonth),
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
      reviews,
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

  /** Doanh thu trong khoảng, xem điều kiện ở revenueBookingWhere */
  private async sumRevenue(range: DateRange): Promise<number> {
    const result = await this.prisma.booking.aggregate({
      where: revenueBookingWhere(range),
      _sum: { totalAmount: true },
    });

    return result._sum.totalAmount ?? 0;
  }

  /**
   * Điểm đánh giá trung bình: toàn thời gian (thẻ KPI chính) và riêng tháng này
   * (tính theo ngày khách gửi đánh giá). Bỏ đánh giá đã bị admin ẩn.
   * averageRating = null khi chưa có đánh giá nào, để giao diện không hiện "0 sao".
   */
  private async getReviewStats(thisMonth: DateRange) {
    const [allTime, monthly] = await Promise.all([
      this.prisma.review.aggregate({
        where: { isDelete: false },
        _avg: { rating: true },
        _count: { _all: true },
      }),
      this.prisma.review.aggregate({
        where: { isDelete: false, createdAt: thisMonth },
        _avg: { rating: true },
        _count: { _all: true },
      }),
    ]);
    const round = (value: number | null) =>
      value === null ? null : Math.round(value * 10) / 10;

    return {
      averageRating: round(allTime._avg.rating),
      totalReviews: allTime._count._all,
      thisMonth: {
        averageRating: round(monthly._avg.rating),
        totalReviews: monthly._count._all,
      },
    };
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

    const staffIds = top.map((s) => s.staffId);
    const [staffs, ratingById] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: staffIds } },
        select: { id: true, fullName: true },
      }),
      this.getStaffRatings(staffIds, range),
    ]);
    const nameById = new Map(staffs.map((s) => [s.id, s.fullName]));

    return top.map((s) => {
      const rating = ratingById.get(s.staffId);
      return {
        ...s,
        fullName: nameById.get(s.staffId) ?? `Nhân viên #${s.staffId}`,
        // null khi tháng này nhân viên chưa có đánh giá nào
        averageRating: rating
          ? Math.round((rating.sum / rating.count) * 10) / 10
          : null,
        reviewCount: rating?.count ?? 0,
      };
    });
  }

  /**
   * Điểm đánh giá của từng nhân viên, theo đánh giá khách gửi trong khoảng (không gồm đánh giá đã ẩn).
   * Đánh giá gắn với cả đơn, nên tính cho MỌI nhân viên làm dịch vụ trong đơn đó, mỗi người
   * một lần — giống cách tính `byStaff` ở GET /reviews/stats.
   */
  private async getStaffRatings(staffIds: number[], range: DateRange) {
    const ratingById = new Map<number, { sum: number; count: number }>();
    if (staffIds.length === 0) return ratingById;

    const staffServiceWhere: Prisma.BookingServiceWhereInput = {
      staffId: { in: staffIds },
      service: { category: { notIn: OPERATIONAL_CATEGORIES } },
    };
    const reviews = await this.prisma.review.findMany({
      where: {
        isDelete: false,
        createdAt: range,
        booking: { bookingServices: { some: staffServiceWhere } },
      },
      select: {
        rating: true,
        booking: {
          select: {
            bookingServices: {
              where: staffServiceWhere,
              select: { staffId: true },
            },
          },
        },
      },
    });

    for (const review of reviews) {
      const reviewedStaff = new Set(
        review.booking.bookingServices.map((bs) => bs.staffId!),
      );
      for (const staffId of reviewedStaff) {
        const entry = ratingById.get(staffId) ?? { sum: 0, count: 0 };
        entry.sum += review.rating;
        entry.count += 1;
        ratingById.set(staffId, entry);
      }
    }

    return ratingById;
  }
}
