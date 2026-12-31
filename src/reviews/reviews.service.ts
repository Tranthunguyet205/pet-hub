import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { toPublicImageUrl } from '../common/utils/image-url.util';
import { OPERATIONAL_CATEGORIES } from '../common/utils/revenue.util';
import { CreateReviewDto } from './dto/create-review.dto';
import { QueryReviewDto } from './dto/query-review.dto';

/** Dịch vụ khách chọn mua của đơn (bỏ các bước vận hành check-in/out, xếp phòng) */
const PURCHASED_SERVICES = {
  where: { service: { category: { notIn: OPERATIONAL_CATEGORIES } } },
  select: {
    service: { select: { id: true, name: true } },
    staff: { select: { id: true, fullName: true } },
  },
  orderBy: { id: 'asc' },
} satisfies Prisma.Booking$bookingServicesArgs;

const REVIEW_INCLUDE = {
  user: { select: { id: true, fullName: true, avatarUrl: true } },
  booking: {
    select: {
      id: true,
      bookingType: true,
      pet: {
        select: {
          id: true,
          name: true,
          species: true,
          breed: true,
          avatarUrl: true,
        },
      },
      bookingServices: PURCHASED_SERVICES,
    },
  },
} satisfies Prisma.ReviewInclude;

type ReviewWithRelations = Prisma.ReviewGetPayload<{
  include: typeof REVIEW_INCLUDE;
}>;

@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  /** OWNER đánh giá một đơn của mình đã COMPLETED; mỗi đơn chỉ 1 lần */
  async create(currentUserId: number, dto: CreateReviewDto) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: dto.bookingId, isDelete: false },
      select: { id: true, userId: true, status: true, review: { select: { id: true } } },
    });

    if (!booking) {
      throw new NotFoundException(`Không tìm thấy đơn đặt lịch với ID: ${dto.bookingId}`);
    }
    if (booking.userId !== currentUserId) {
      throw new ForbiddenException('Bạn chỉ được đánh giá đơn của chính mình');
    }
    if (booking.status !== BookingStatus.COMPLETED) {
      throw new BadRequestException('Chỉ đánh giá được đơn đã hoàn thành');
    }
    if (booking.review) {
      throw new ConflictException('Đơn này đã được đánh giá');
    }

    try {
      const review = await this.prisma.review.create({
        data: {
          bookingId: dto.bookingId,
          userId: currentUserId,
          rating: dto.rating,
          comment: dto.comment?.trim() || null,
        },
        include: REVIEW_INCLUDE,
      });
      return this.toResponse(review);
    } catch (error) {
      // Hai request gửi cùng lúc: request sau vướng unique bookingId
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Đơn này đã được đánh giá');
      }
      throw error;
    }
  }

  /**
   * Danh sách đánh giá có phân trang.
   * - ADMIN: tất cả.
   * - STAFF: đánh giá của các đơn mình có tham gia làm dịch vụ.
   * - OWNER: đánh giá của chính mình.
   */
  async findAll(currentUserId: number, currentUserRole: Role, query: QueryReviewDto) {
    const { page = 1, limit = 10, rating, bookingId, serviceId, staffId } = query;
    const and: Prisma.ReviewWhereInput[] = [{ isDelete: false }];

    if (currentUserRole === Role.OWNER) and.push({ userId: currentUserId });
    if (currentUserRole === Role.STAFF) {
      and.push({
        booking: { bookingServices: { some: { staffId: currentUserId } } },
      });
    }
    if (rating) and.push({ rating });
    if (bookingId) and.push({ bookingId });
    if (serviceId) {
      and.push({ booking: { bookingServices: { some: { serviceId } } } });
    }
    if (staffId) {
      and.push({ booking: { bookingServices: { some: { staffId } } } });
    }

    const keyword = query.search?.trim();
    if (keyword) {
      and.push({
        OR: [
          { user: { fullName: { contains: keyword, mode: 'insensitive' } } },
          { booking: { pet: { name: { contains: keyword, mode: 'insensitive' } } } },
          { comment: { contains: keyword, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.ReviewWhereInput = { AND: and };

    const [reviews, total, aggregate] = await Promise.all([
      this.prisma.review.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: REVIEW_INCLUDE,
      }),
      this.prisma.review.count({ where }),
      this.prisma.review.aggregate({ where, _avg: { rating: true } }),
    ]);

    return {
      data: reviews.map((r) => this.toResponse(r)),
      summary: {
        total,
        averageRating: roundRating(aggregate._avg.rating),
      },
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Thống kê đánh giá cho ADMIN (Section 19): điểm trung bình, số lượng,
   * phân bố số sao, theo dịch vụ và theo nhân viên.
   *
   * Đánh giá gắn với cả đơn, nên một đánh giá được tính cho MỌI dịch vụ /
   * nhân viên của đơn đó (mỗi dịch vụ / nhân viên một lần).
   */
  async getStats() {
    const reviews = await this.prisma.review.findMany({
      where: { isDelete: false },
      select: {
        rating: true,
        booking: { select: { bookingServices: PURCHASED_SERVICES } },
      },
    });

    const distribution: Record<1 | 2 | 3 | 4 | 5, number> = {
      1: 0,
      2: 0,
      3: 0,
      4: 0,
      5: 0,
    };
    const byService = new RatingBuckets();
    const byStaff = new RatingBuckets();
    let ratingSum = 0;

    for (const review of reviews) {
      ratingSum += review.rating;
      distribution[review.rating as 1 | 2 | 3 | 4 | 5] += 1;

      const items = review.booking.bookingServices;
      const services = new Map(items.map((bs) => [bs.service.id, bs.service.name]));
      const staffs = new Map(
        items.filter((bs) => bs.staff).map((bs) => [bs.staff!.id, bs.staff!.fullName]),
      );

      services.forEach((name, id) => byService.add(id, name, review.rating));
      staffs.forEach((name, id) => byStaff.add(id, name, review.rating));
    }

    return {
      totalReviews: reviews.length,
      averageRating: reviews.length ? roundRating(ratingSum / reviews.length) : null,
      distribution,
      byService: byService.toList().map(({ id, ...rest }) => ({ serviceId: id, ...rest })),
      byStaff: byStaff
        .toList()
        .map(({ id, name, ...rest }) => ({ staffId: id, fullName: name, ...rest })),
    };
  }

  /** ADMIN ẩn đánh giá (xóa mềm). Đơn đó không đánh giá lại được. */
  async remove(id: number) {
    const { count } = await this.prisma.review.updateMany({
      where: { id, isDelete: false },
      data: { isDelete: true },
    });
    if (count === 0) {
      throw new NotFoundException(`Không tìm thấy đánh giá với ID: ${id}`);
    }
    return { message: 'Đã ẩn đánh giá' };
  }

  private toResponse(review: ReviewWithRelations) {
    const { booking, user } = review;
    const items = booking.bookingServices;
    const staffs = new Map(items.filter((bs) => bs.staff).map((bs) => [bs.staff!.id, bs.staff!]));

    return {
      id: review.id,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt,
      bookingId: booking.id,
      bookingType: booking.bookingType,
      owner: { ...user, avatarUrl: toPublicImageUrl(user.avatarUrl) },
      pet: { ...booking.pet, avatarUrl: toPublicImageUrl(booking.pet.avatarUrl) },
      services: items.map((bs) => bs.service),
      staffs: [...staffs.values()],
    };
  }
}

/** Làm tròn 1 chữ số thập phân, ví dụ 4.666 -> 4.7 */
function roundRating(value: number | null): number | null {
  return value === null ? null : Math.round(value * 10) / 10;
}

/** Gom số sao theo khóa (dịch vụ / nhân viên) */
class RatingBuckets {
  private readonly buckets = new Map<number, { name: string; count: number; sum: number }>();

  add(id: number, name: string, rating: number) {
    const bucket = this.buckets.get(id) ?? { name, count: 0, sum: 0 };
    bucket.count += 1;
    bucket.sum += rating;
    this.buckets.set(id, bucket);
  }

  /** Nhiều đánh giá nhất lên trước, bằng nhau thì điểm cao hơn lên trước */
  toList() {
    return [...this.buckets.entries()]
      .map(([id, b]) => ({
        id,
        name: b.name,
        reviewCount: b.count,
        averageRating: roundRating(b.sum / b.count)!,
      }))
      .sort(
        (a, b) => b.reviewCount - a.reviewCount || b.averageRating - a.averageRating || a.id - b.id,
      );
  }
}
