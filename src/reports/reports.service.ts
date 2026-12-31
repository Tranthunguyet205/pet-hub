import { Injectable } from '@nestjs/common';
import { BookingType, PaymentMethod, PaymentStatus, ServiceCategory } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { businessDateString, businessDayStart } from '../common/utils/business-time.util';
import { DateRange, revenueBookingWhere } from '../common/utils/revenue.util';

interface RevenueBucket {
  revenue: number;
  completedBookings: number;
  groomingRevenue: number;
  boardingRevenue: number;
}

const emptyBucket = (): RevenueBucket => ({
  revenue: 0,
  completedBookings: 0,
  groomingRevenue: 0,
  boardingRevenue: 0,
});

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Báo cáo doanh thu theo 12 tháng của một năm (giờ VN).
   * Cách tính doanh thu giống Dashboard (xem revenueBookingWhere): đơn COMPLETED,
   * chưa hoàn tiền, tính vào tháng trả thú cưng.
   */
  async getRevenueReport(year?: number, now: Date = new Date()) {
    const reportYear = year ?? Number(businessDateString(now).slice(0, 4));

    const [bookings, previousYear] = await Promise.all([
      this.prisma.booking.findMany({
        where: revenueBookingWhere(this.yearRange(reportYear)),
        select: {
          totalAmount: true,
          bookingType: true,
          paymentStatus: true,
          paymentMethod: true,
          bookingServices: {
            where: { service: { category: ServiceCategory.CHECK_OUT } },
            select: { actualEndTime: true },
          },
        },
      }),
      this.prisma.booking.aggregate({
        where: revenueBookingWhere(this.yearRange(reportYear - 1)),
        _sum: { totalAmount: true },
      }),
    ]);

    const months = Array.from({ length: 12 }, emptyBucket);
    const totals = emptyBucket();
    let paidRevenue = 0;
    const byMethod = new Map<PaymentMethod, { count: number; amount: number }>();

    for (const booking of bookings) {
      const checkOutAt = booking.bookingServices[0]?.actualEndTime;
      if (!checkOutAt) continue;

      const monthIndex = Number(businessDateString(checkOutAt).slice(5, 7)) - 1;
      for (const bucket of [months[monthIndex], totals]) {
        bucket.revenue += booking.totalAmount;
        bucket.completedBookings += 1;
        if (booking.bookingType === BookingType.GROOMING) {
          bucket.groomingRevenue += booking.totalAmount;
        } else {
          bucket.boardingRevenue += booking.totalAmount;
        }
      }

      if (booking.paymentStatus === PaymentStatus.PAID) {
        paidRevenue += booking.totalAmount;
        if (booking.paymentMethod) {
          const entry = byMethod.get(booking.paymentMethod) ?? { count: 0, amount: 0 };
          entry.count += 1;
          entry.amount += booking.totalAmount;
          byMethod.set(booking.paymentMethod, entry);
        }
      }
    }

    const previousYearRevenue = previousYear._sum.totalAmount ?? 0;

    return {
      year: reportYear,
      totals: {
        ...totals,
        averageOrderValue: totals.completedBookings
          ? Math.round(totals.revenue / totals.completedBookings)
          : 0,
        // Đã thu tiền (PAID) và chưa ghi nhận thanh toán (UNPAID)
        paidRevenue,
        unpaidRevenue: totals.revenue - paidRevenue,
      },
      previousYear: {
        revenue: previousYearRevenue,
        // null khi năm trước không có doanh thu (không chia được cho 0)
        changePercent:
          previousYearRevenue > 0
            ? Math.round(((totals.revenue - previousYearRevenue) / previousYearRevenue) * 100)
            : null,
      },
      months: months.map((bucket, i) => ({ month: i + 1, ...bucket })),
      byPaymentMethod: Object.values(PaymentMethod).map((method) => ({
        method,
        count: byMethod.get(method)?.count ?? 0,
        amount: byMethod.get(method)?.amount ?? 0,
      })),
    };
  }

  /** Từ 00:00 ngày 1/1 đến trước 00:00 ngày 1/1 năm sau, giờ VN */
  private yearRange(year: number): DateRange {
    return {
      gte: businessDayStart(`${year}-01-01`),
      lt: businessDayStart(`${year + 1}-01-01`),
    };
  }
}
