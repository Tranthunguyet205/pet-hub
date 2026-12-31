import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingStatus, PaymentStatus, Prisma, Role, ServiceCategory } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { calculateBookingCost } from '../bookings/utils/booking-cost.util';
import { businessDateString, parseBusinessRangeBoundary } from '../common/utils/business-time.util';
import { OPERATIONAL_CATEGORIES } from '../common/utils/revenue.util';
import { QueryInvoiceDto } from './dto/query-invoice.dto';
import { UpdatePaymentDto } from './dto/update-payment.dto';

const INVOICE_INCLUDE = {
  user: {
    select: { id: true, fullName: true, email: true, phoneNumber: true },
  },
  pet: { select: { id: true, name: true, species: true, breed: true } },
  bookingServices: {
    include: {
      service: { select: { id: true, name: true, category: true } },
      staff: { select: { id: true, fullName: true } },
    },
    orderBy: { id: 'asc' },
  },
  bookingBoardingRoom: {
    include: { boardingRoom: { select: { id: true, name: true } } },
  },
} satisfies Prisma.BookingInclude;

type InvoiceBooking = Prisma.BookingGetPayload<{
  include: typeof INVOICE_INCLUDE;
}>;

/** Trạng thái thanh toán hiện tại bắt buộc để chuyển sang trạng thái đích */
const PAYMENT_TRANSITIONS: Record<string, PaymentStatus> = {
  [PaymentStatus.PAID]: PaymentStatus.UNPAID,
  [PaymentStatus.REFUNDED]: PaymentStatus.PAID,
};

/**
 * Hóa đơn (Section 16, 17) không có bảng riêng: mỗi đơn đặt lịch đã COMPLETED
 * là một hóa đơn, vì lúc chuyển COMPLETED hệ thống đã chốt `totalAmount`.
 * Thông tin thanh toán nằm sẵn trên Booking (paymentStatus, paymentMethod, paidAt).
 */
@Injectable()
export class InvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Danh sách hóa đơn + tổng tiền theo trạng thái thanh toán (theo bộ lọc, bỏ qua phân trang) */
  async findAll(currentUserId: number, currentUserRole: Role, query: QueryInvoiceDto) {
    const { page = 1, limit = 10 } = query;
    const where = this.buildWhere(currentUserId, currentUserRole, query);

    // Tổng hợp không lọc theo paymentStatus, để thẻ "Đã thu / Chưa thu" luôn đủ số
    const summaryWhere = this.buildWhere(currentUserId, currentUserRole, {
      ...query,
      paymentStatus: undefined,
    });

    const [bookings, total, groups] = await Promise.all([
      this.prisma.booking.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { id: 'desc' },
        include: INVOICE_INCLUDE,
      }),
      this.prisma.booking.count({ where }),
      this.prisma.booking.groupBy({
        by: ['paymentStatus'],
        where: summaryWhere,
        _count: { _all: true },
        _sum: { totalAmount: true },
      }),
    ]);

    const summaryOf = (status: PaymentStatus) => {
      const group = groups.find((g) => g.paymentStatus === status);
      return {
        count: group?._count._all ?? 0,
        amount: group?._sum.totalAmount ?? 0,
      };
    };

    return {
      data: bookings.map((b) => this.toInvoice(b)),
      summary: {
        paid: summaryOf(PaymentStatus.PAID),
        unpaid: summaryOf(PaymentStatus.UNPAID),
        refunded: summaryOf(PaymentStatus.REFUNDED),
      },
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /** Chi tiết hóa đơn của một đơn đặt lịch (OWNER chỉ xem được đơn của mình) */
  async findOne(bookingId: number, currentUserId: number, currentUserRole: Role) {
    const booking = await this.getInvoiceBooking(bookingId, currentUserId, currentUserRole);
    return this.toInvoice(booking);
  }

  /**
   * Ghi nhận thanh toán hoặc hoàn tiền (ADMIN, STAFF).
   * - UNPAID -> PAID     : bắt buộc paymentMethod, ghi paidAt = bây giờ.
   * - PAID   -> REFUNDED : giữ nguyên phương thức và paidAt để đối soát.
   */
  async updatePayment(
    bookingId: number,
    dto: UpdatePaymentDto,
    currentUserId: number,
    currentUserRole: Role,
  ) {
    const booking = await this.getInvoiceBooking(bookingId, currentUserId, currentUserRole);

    const requiredStatus = PAYMENT_TRANSITIONS[dto.paymentStatus];
    if (booking.paymentStatus !== requiredStatus) {
      throw new BadRequestException(
        `Không thể chuyển thanh toán từ ${booking.paymentStatus} sang ${dto.paymentStatus}`,
      );
    }

    const data: Prisma.BookingUpdateManyMutationInput = {
      paymentStatus: dto.paymentStatus,
    };
    if (dto.paymentNote !== undefined) {
      data.paymentNote = dto.paymentNote.trim() || null;
    }
    if (dto.paymentStatus === PaymentStatus.PAID) {
      data.paymentMethod = dto.paymentMethod;
      data.paidAt = new Date();
    }

    // Điều kiện trên paymentStatus chặn 2 người cùng ghi nhận một lúc
    const { count } = await this.prisma.booking.updateMany({
      where: { id: bookingId, paymentStatus: requiredStatus },
      data,
    });
    if (count === 0) {
      throw new ConflictException(
        'Trạng thái thanh toán vừa được người khác cập nhật, vui lòng tải lại',
      );
    }

    return this.findOne(bookingId, currentUserId, currentUserRole);
  }

  private async getInvoiceBooking(
    bookingId: number,
    currentUserId: number,
    currentUserRole: Role,
  ): Promise<InvoiceBooking> {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, isDelete: false },
      include: INVOICE_INCLUDE,
    });

    if (!booking) {
      throw new NotFoundException(`Không tìm thấy đơn đặt lịch với ID: ${bookingId}`);
    }
    if (currentUserRole === Role.OWNER && booking.userId !== currentUserId) {
      throw new ForbiddenException('Bạn không có quyền xem hóa đơn này');
    }
    if (booking.status !== BookingStatus.COMPLETED) {
      throw new BadRequestException('Đơn chưa hoàn thành (check-out) nên chưa có hóa đơn');
    }

    return booking;
  }

  private buildWhere(
    currentUserId: number,
    currentUserRole: Role,
    query: QueryInvoiceDto,
  ): Prisma.BookingWhereInput {
    const { paymentStatus, paymentMethod, bookingType, search, from, to } = query;
    const and: Prisma.BookingWhereInput[] = [{ isDelete: false, status: BookingStatus.COMPLETED }];

    if (currentUserRole === Role.OWNER) and.push({ userId: currentUserId });
    if (paymentStatus) and.push({ paymentStatus });
    if (paymentMethod) and.push({ paymentMethod });
    if (bookingType) and.push({ bookingType });

    // Ngày hóa đơn = lúc trả thú cưng (bước CHECK_OUT)
    const fromDate = parseBusinessRangeBoundary(from, 'start');
    const toDate = parseBusinessRangeBoundary(to, 'end');
    if (fromDate || toDate) {
      and.push({
        bookingServices: {
          some: {
            service: { category: ServiceCategory.CHECK_OUT },
            actualEndTime: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          },
        },
      });
    }

    const keyword = search?.trim();
    if (keyword) {
      const or: Prisma.BookingWhereInput[] = [
        { pet: { name: { contains: keyword, mode: 'insensitive' } } },
        { user: { fullName: { contains: keyword, mode: 'insensitive' } } },
        { user: { phoneNumber: { contains: keyword, mode: 'insensitive' } } },
        { user: { email: { contains: keyword, mode: 'insensitive' } } },
      ];
      // "12" hoặc "INV-2026-00012" -> tìm theo mã đơn
      const idMatch = /^(?:INV-\d{4}-)?0*(\d{1,9})$/i.exec(keyword);
      if (idMatch) or.push({ id: Number(idMatch[1]) });
      and.push({ OR: or });
    }

    return { AND: and };
  }

  private toInvoice(booking: InvoiceBooking) {
    const cost = calculateBookingCost(booking);
    const checkOut = booking.bookingServices.find(
      (bs) => bs.service.category === ServiceCategory.CHECK_OUT,
    );
    const issuedAt = checkOut?.actualEndTime ?? booking.updatedAt;

    // Bước vận hành miễn phí (check-in/out, xếp phòng) không in lên hóa đơn
    const serviceItems = booking.bookingServices
      .filter((bs) => bs.price > 0 || !OPERATIONAL_CATEGORIES.includes(bs.service.category))
      .map((bs) => ({
        id: `service-${bs.id}`,
        type: 'SERVICE' as const,
        name: bs.service.name,
        category: bs.service.category,
        staffName: bs.staff?.fullName ?? null,
        quantity: 1,
        unitPrice: bs.price,
        amount: bs.price,
      }));

    const room = booking.bookingBoardingRoom;
    const roomItems = room
      ? [
          {
            id: `room-${room.id}`,
            type: 'ROOM' as const,
            name: `Lưu trú ${room.boardingRoom.name}`,
            category: null,
            staffName: null,
            quantity: cost.stayNights,
            unitPrice: room.pricePerNight,
            amount: cost.roomAmount,
          },
        ]
      : [];

    return {
      bookingId: booking.id,
      invoiceNumber: `INV-${businessDateString(issuedAt).slice(0, 4)}-${String(booking.id).padStart(
        5,
        '0',
      )}`,
      issuedAt,
      bookingType: booking.bookingType,
      customer: booking.user,
      pet: booking.pet,
      items: [...serviceItems, ...roomItems],
      serviceAmount: cost.serviceAmount,
      roomAmount: cost.roomAmount,
      // Số đã chốt lúc COMPLETED; đơn cũ chưa chốt (= 0) thì tính lại
      totalAmount: booking.totalAmount > 0 ? booking.totalAmount : cost.totalAmount,
      paymentStatus: booking.paymentStatus,
      paymentMethod: booking.paymentMethod,
      paidAt: booking.paidAt,
      paymentNote: booking.paymentNote,
    };
  }
}
