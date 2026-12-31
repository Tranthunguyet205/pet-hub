import { BadRequestException } from '@nestjs/common';
import { BookingStatus, Prisma } from '@prisma/client';

/**
 * Tính khoảng thời gian chiếm dụng của một đơn đặt lịch, phục vụ việc chống trùng lịch
 * (PET_HUB_SPEC mục 11 và BR-01).
 *
 * Vấn đề: đơn GROOMING chỉ có `expectedCheckInDate`, không có mốc kết thúc
 * (form đặt lịch của chủ nuôi không hỏi giờ trả với dịch vụ grooming).
 * Không có mốc kết thúc thì không tính được overlap. May là `Service.durationMinutes`
 * đã có sẵn, nên giờ kết thúc = giờ nhận + tổng thời lượng các bước trong đơn.
 */

export interface TimeRange {
  start: Date;
  end: Date;
}

/**
 * Sàn thời lượng của một đơn. Dùng cho trường hợp dữ liệu dịch vụ thiếu
 * `durationMinutes` (= 0), nếu không đơn sẽ có khoảng bằng 0 và không bao giờ bị coi là trùng.
 */
export const MIN_BOOKING_MINUTES = 30;

interface BookingLike {
  expectedCheckInDate: Date | string | null;
  expectedCheckOutDate: Date | string | null;
  bookingServices?: Array<{
    service?: { durationMinutes?: number | null } | null;
  }> | null;
}

/**
 * Trả về khoảng [start, end) mà đơn chiếm dụng, hoặc null nếu đơn chưa có giờ nhận.
 *
 * - BOARDING (có `expectedCheckOutDate`): lấy đúng hai mốc dự kiến.
 * - GROOMING: cộng tổng `durationMinutes` của mọi bước trong đơn (kể cả CHECK_IN/CHECK_OUT,
 *   vì hai bước đó cũng chiếm thời gian của nhân viên).
 *
 * @param extraDurationMinutes thời lượng của dịch vụ sắp được thêm vào đơn
 *   (dùng khi kiểm tra trước lúc gọi POST /booking-services). Chỉ cộng cho đơn
 *   không có mốc trả — đơn lưu trú đã cố định ngày trả nên thêm dịch vụ không dài thêm.
 */
export function getBookingTimeRange(
  booking: BookingLike | null | undefined,
  extraDurationMinutes = 0,
): TimeRange | null {
  if (!booking?.expectedCheckInDate) return null;

  const start = new Date(booking.expectedCheckInDate);
  if (Number.isNaN(start.getTime())) return null;

  if (booking.expectedCheckOutDate) {
    const end = new Date(booking.expectedCheckOutDate);
    if (!Number.isNaN(end.getTime()) && end > start) {
      return { start, end };
    }
  }

  const serviceMinutes = (booking.bookingServices ?? []).reduce(
    (sum, bs) => sum + (bs?.service?.durationMinutes ?? 0),
    0,
  );
  const totalMinutes = Math.max(
    serviceMinutes + extraDurationMinutes,
    MIN_BOOKING_MINUTES,
  );

  return {
    start,
    end: new Date(start.getTime() + totalMinutes * 60 * 1000),
  };
}

/**
 * Hai khoảng thời gian có giao nhau hay không.
 * Công thức theo spec mục 11: `RequestedStart < ExistingEnd AND RequestedEnd > ExistingStart`.
 * Dùng so sánh chặt (`<`, `>`) nên hai ca liền kề (ca này kết thúc đúng lúc ca sau bắt đầu)
 * KHÔNG bị coi là trùng.
 */
export function rangesOverlap(a: TimeRange, b: TimeRange): boolean {
  return a.start < b.end && a.end > b.start;
}

/**
 * Giới hạn cửa sổ truy vấn khi đi tìm đơn có khả năng trùng.
 * Mọi đơn đang hoạt động bắt đầu trước hoặc tại `range.end` đều có thể giao với
 * khoảng [range.start, range.end), bất kể thời gian lưu trú kéo dài bao lâu.
 */
export function conflictSearchWindow(range: TimeRange): { lte: Date } {
  return {
    lte: range.end,
  };
}

/**
 * Namespace cho PostgreSQL transaction-level advisory lock (`pg_advisory_xact_lock`).
 * Thứ tự enum là thứ tự khóa bắt buộc để tránh deadlock khi một transaction khóa nhiều tài nguyên:
 * SLOT -> PET -> BOOKING -> STAFF -> ROOM.
 */
export enum BookingLockNamespace {
  SLOT = 1,
  PET = 2,
  BOOKING = 3,
  STAFF = 4,
  ROOM = 5,
}

/**
 * Lấy PostgreSQL advisory lock cấp transaction (`pg_advisory_xact_lock(int4, int4)`).
 * Lock tự động giải phóng khi transaction commit hoặc rollback.
 * Dùng tagged template của Prisma (`$executeRaw`) để tham số hóa hoàn toàn, chống SQL injection.
 */
export async function acquireBookingAdvisoryLock(
  tx: Prisma.TransactionClient,
  namespace: BookingLockNamespace,
  key: string | number,
): Promise<void> {
  const keyText = String(key);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${namespace}::int4, hashtext(${keyText}::text))`;
}

/**
 * Lấy nhiều advisory lock trong cùng một namespace theo thứ tự tăng dần cố định
 * để ngăn deadlock giữa các transaction đồng thời.
 */
export async function acquireBookingAdvisoryLocks(
  tx: Prisma.TransactionClient,
  namespace: BookingLockNamespace,
  keys: Array<string | number>,
): Promise<void> {
  const uniqueSorted = Array.from(new Set(keys.map((k) => String(k)))).sort(
    (a, b) => {
      const numA = Number(a);
      const numB = Number(b);
      if (Number.isFinite(numA) && Number.isFinite(numB)) {
        return numA - numB;
      }
      return a.localeCompare(b);
    },
  );

  for (const key of uniqueSorted) {
    await acquireBookingAdvisoryLock(tx, namespace, key);
  }
}

export type BookingDbClient = Pick<
  Prisma.TransactionClient,
  'booking' | 'bookingService' | 'user'
>;

/**
 * Spec mục 11 — Không để một thú cưng có 2 lịch hẹn trùng khung giờ.
 */
export async function assertNoPetConflict(
  db: BookingDbClient,
  petId: number,
  range: TimeRange,
  excludeBookingId?: number,
): Promise<void> {
  const window = conflictSearchWindow(range);

  const candidates = await db.booking.findMany({
    where: {
      petId,
      isDelete: false,
      status: {
        notIn: [
          BookingStatus.COMPLETED,
          BookingStatus.CANCELLED,
          BookingStatus.NO_SHOW,
        ],
      },
      expectedCheckInDate: window,
      ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
    },
    include: {
      bookingServices: { include: { service: true } },
    },
  });

  const clash = candidates.find((other) => {
    const otherRange = getBookingTimeRange(other);
    return otherRange ? rangesOverlap(range, otherRange) : false;
  });

  if (clash) {
    throw new BadRequestException(
      `Thú cưng này đã có lịch hẹn trùng khung giờ (đơn #${clash.id}). ` +
        `Nếu muốn làm thêm dịch vụ, hãy thêm vào đơn đang có thay vì tạo đơn mới.`,
    );
  }
}

/**
 * Spec mục 11 — Nhân viên không được có 2 booking trùng thời gian.
 */
export async function assertStaffAvailable(
  db: BookingDbClient,
  staffId: number,
  range: TimeRange | null,
  currentBookingId: number,
): Promise<void> {
  if (!range) return;

  const window = conflictSearchWindow(range);

  const assignments = await db.bookingService.findMany({
    where: {
      staffId,
      bookingId: { not: currentBookingId },
      booking: {
        isDelete: false,
        status: {
          notIn: [
            BookingStatus.COMPLETED,
            BookingStatus.CANCELLED,
            BookingStatus.NO_SHOW,
          ],
        },
        expectedCheckInDate: window,
      },
    },
    include: {
      booking: {
        include: { bookingServices: { include: { service: true } } },
      },
    },
  });

  const seen = new Set<number>();
  for (const item of assignments) {
    if (seen.has(item.bookingId)) continue;
    seen.add(item.bookingId);

    const otherRange = getBookingTimeRange(item.booking);
    if (otherRange && rangesOverlap(range, otherRange)) {
      const staff = await db.user.findUnique({
        where: { id: staffId },
        select: { fullName: true },
      });
      throw new BadRequestException(
        `Nhân viên ${staff?.fullName ?? staffId} đã có ca khác trùng khung giờ này ` +
          `(đơn #${item.bookingId}). Vui lòng chọn nhân viên khác.`,
      );
    }
  }
}
