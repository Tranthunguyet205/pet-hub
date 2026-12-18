import { BookingStatus, PaymentStatus, Prisma, ServiceCategory } from '@prisma/client';

/** Khoảng thời gian nửa mở [gte, lt) */
export interface DateRange {
  gte: Date;
  lt: Date;
}

/** Các bước vận hành, không phải dịch vụ khách chọn mua nên không đưa vào thống kê */
export const OPERATIONAL_CATEGORIES: ServiceCategory[] = [
  ServiceCategory.CHECK_IN,
  ServiceCategory.CHECK_OUT,
  ServiceCategory.ASSIGN_ROOM,
];

/** Đơn không diễn ra: không tính vào lượt đặt, số ca hay doanh thu */
export const VOID_STATUSES: BookingStatus[] = [BookingStatus.CANCELLED, BookingStatus.NO_SHOW];

/**
 * Điều kiện của một đơn được tính doanh thu: đơn COMPLETED, chưa hoàn tiền,
 * tính vào ngày trả thú cưng (actualEndTime của bước CHECK_OUT, ghi cùng lúc
 * chốt `totalAmount` ở BookingsService.updateStatus).
 *
 * Đơn hoàn thành nhưng chưa ghi nhận thanh toán (UNPAID) VẪN được tính, vì
 * dữ liệu cũ chưa có thanh toán. Dashboard, báo cáo và hóa đơn đều dùng hàm này
 * để các con số khớp nhau.
 *
 * @param range Bỏ trống để lấy mọi thời điểm.
 */
export function revenueBookingWhere(range?: DateRange): Prisma.BookingWhereInput {
  return {
    isDelete: false,
    status: BookingStatus.COMPLETED,
    paymentStatus: { not: PaymentStatus.REFUNDED },
    bookingServices: {
      some: {
        service: { category: ServiceCategory.CHECK_OUT },
        actualEndTime: range ?? { not: null },
      },
    },
  };
}
