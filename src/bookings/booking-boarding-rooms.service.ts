import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBookingBoardingRoomDto } from './dto/create-booking-boarding-room.dto';
import { UpdateBookingBoardingRoomDto } from './dto/update-booking-boarding-room.dto';
import { BookingStatus, BookingType, Prisma, RoomStatus } from '@prisma/client';
import {
  BookingLockNamespace,
  acquireBookingAdvisoryLock,
  acquireBookingAdvisoryLocks,
} from './utils/booking-time.util';

@Injectable()
export class BookingBoardingRoomsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Kiểm tra phòng lưu trú tồn tại, không bảo trì và chưa thuộc đơn nào đang hoạt động.
   */
  private async assertRoomAssignable(
    tx: Prisma.TransactionClient,
    boardingRoomId: number,
    excludeBookingBoardingRoomId?: number,
  ) {
    const room = await tx.boardingRoom.findFirst({
      where: {
        id: boardingRoomId,
        isDelete: false,
      },
    });

    if (!room) {
      throw new NotFoundException(
        `Không tìm thấy phòng lưu trú với ID: ${boardingRoomId}`,
      );
    }

    if (room.status === RoomStatus.MAINTENANCE) {
      throw new BadRequestException(
        `Phòng lưu trú "${room.name}" đang bảo trì, không thể gán cho đơn đặt lịch.`,
      );
    }

    // (đơn đã COMPLETED / CANCELLED / NO_SHOW thì coi như đã trả phòng)
    const conflict = await tx.bookingBoardingRoom.findFirst({
      where: {
        boardingRoomId,
        ...(excludeBookingBoardingRoomId
          ? { id: { not: excludeBookingBoardingRoomId } }
          : {}),
        booking: {
          isDelete: false,
          status: {
            notIn: [
              BookingStatus.COMPLETED,
              BookingStatus.CANCELLED,
              BookingStatus.NO_SHOW,
            ],
          },
        },
      },
      include: {
        booking: true,
      },
    });

    if (conflict) {
      throw new BadRequestException(
        `Phòng lưu trú "${room.name}" (ID: ${room.id}) hiện đang được sử dụng bởi đơn đặt lịch ID: ${conflict.bookingId} (Trạng thái: ${conflict.booking.status}). Vui lòng chọn phòng khác.`,
      );
    }

    return room;
  }

  /**
   * POST /api/booking-boarding-rooms
   * Gán phòng lưu trú vào đơn đặt lịch loại BOARDING (Admin & Staff Only)
   */
  async create(createDto: CreateBookingBoardingRoomDto) {
    return this.prisma.$transaction(async (tx) => {
      // Khóa theo thứ tự cố định: BOOKING -> ROOM
      await acquireBookingAdvisoryLock(
        tx,
        BookingLockNamespace.BOOKING,
        createDto.bookingId,
      );
      await acquireBookingAdvisoryLock(
        tx,
        BookingLockNamespace.ROOM,
        createDto.boardingRoomId,
      );

      // 1. Kiểm tra đơn đặt lịch tồn tại và chưa bị soft-delete
      const booking = await tx.booking.findFirst({
        where: {
          id: createDto.bookingId,
          isDelete: false,
        },
        include: {
          bookingBoardingRoom: true,
        },
      });

      if (!booking) {
        throw new NotFoundException(
          `Không tìm thấy đơn đặt lịch với ID: ${createDto.bookingId}`,
        );
      }

      // 2. Kiểm tra loại đơn đặt lịch: Chỉ BOARDING mới được gán phòng
      if (booking.bookingType !== BookingType.BOARDING) {
        throw new BadRequestException(
          'Chỉ có thể gán phòng lưu trú cho đơn đặt lịch loại BOARDING',
        );
      }

      // 3. Ràng buộc 1 Booking chỉ được gán tối đa 1 BookingBoardingRoom
      if (booking.bookingBoardingRoom) {
        throw new BadRequestException(
          'Đơn đặt lịch này đã được gán phòng lưu trú. Mỗi đơn chỉ được gán tối đa 1 phòng.',
        );
      }

      // 4 & 5. Kiểm tra phòng lưu trú tồn tại, không bảo trì và chưa có đơn đang hoạt động
      const room = await this.assertRoomAssignable(tx, createDto.boardingRoomId);

      // 6. Đơn giá lưu trú theo đêm (pricePerNight) luôn lấy trực tiếp từ BoardingRoom
      const pricePerNight = room.pricePerNight;

      // 7. Tạo bản ghi BookingBoardingRoom
      const created = await tx.bookingBoardingRoom.create({
        data: {
          bookingId: createDto.bookingId,
          boardingRoomId: createDto.boardingRoomId,
          pricePerNight,
        },
        include: {
          boardingRoom: true,
          booking: {
            include: {
              pet: true,
              user: {
                select: {
                  id: true,
                  fullName: true,
                  email: true,
                  phoneNumber: true,
                },
              },
            },
          },
        },
      });

      // 8. Nếu thú cưng đã vào ở rồi mới gán phòng -> khóa phòng luôn
      if (
        booking.status === BookingStatus.CHECKED_IN ||
        booking.status === BookingStatus.IN_PROGRESS
      ) {
        await tx.boardingRoom.update({
          where: { id: room.id },
          data: { status: RoomStatus.OCCUPIED },
        });
      }

      return created;
    });
  }

  /**
   * PATCH /api/booking-boarding-rooms/:id
   * Cập nhật thông tin phòng lưu trú / đổi phòng trong đơn đặt lịch (Admin & Staff Only)
   */
  async update(id: number, updateDto: UpdateBookingBoardingRoomDto) {
    const initial = await this.prisma.bookingBoardingRoom.findUnique({
      where: { id },
      select: { id: true, bookingId: true, boardingRoomId: true },
    });

    if (!initial) {
      throw new NotFoundException(
        `Không tìm thấy bản ghi phòng lưu trú đơn đặt lịch với ID: ${id}`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      // Khóa theo thứ tự cố định: BOOKING -> ROOM (ID tăng dần)
      await acquireBookingAdvisoryLock(
        tx,
        BookingLockNamespace.BOOKING,
        initial.bookingId,
      );

      const roomIdsToLock = [initial.boardingRoomId];
      if (updateDto.boardingRoomId !== undefined) {
        roomIdsToLock.push(updateDto.boardingRoomId);
      }
      await acquireBookingAdvisoryLocks(
        tx,
        BookingLockNamespace.ROOM,
        roomIdsToLock,
      );

      // 1. Tìm bản ghi BookingBoardingRoom
      const existing = await tx.bookingBoardingRoom.findUnique({
        where: { id },
        include: {
          boardingRoom: true,
          booking: true,
        },
      });

      if (!existing) {
        throw new NotFoundException(
          `Không tìm thấy bản ghi phòng lưu trú đơn đặt lịch với ID: ${id}`,
        );
      }

      const updateData: { pricePerNight?: number; boardingRoomId?: number } = {};

      // 2. Đổi phòng (nếu có yêu cầu)
      let newRoom: { id: number; name: string; pricePerNight: number } | null = null;

      if (
        updateDto.boardingRoomId !== undefined &&
        updateDto.boardingRoomId !== existing.boardingRoomId
      ) {
        // Đơn đã kết thúc thì không đổi phòng nữa
        if (
          existing.booking.status === BookingStatus.COMPLETED ||
          existing.booking.status === BookingStatus.CANCELLED ||
          existing.booking.status === BookingStatus.NO_SHOW
        ) {
          throw new BadRequestException(
            'Không thể đổi phòng cho đơn đặt lịch đã kết thúc',
          );
        }

        const room = await this.assertRoomAssignable(
          tx,
          updateDto.boardingRoomId,
          id,
        );

        newRoom = room;
        updateData.boardingRoomId = room.id;
        // Đơn giá mặc định lấy theo phòng mới
        updateData.pricePerNight = room.pricePerNight;
      }

      // 3. Cập nhật đơn giá lưu trú theo đêm (ưu tiên giá client truyền lên)
      if (updateDto.pricePerNight !== undefined) {
        updateData.pricePerNight = updateDto.pricePerNight;
      }

      // 4. Nếu thú cưng đã vào ở, chuyển trạng thái phòng cũ -> AVAILABLE, phòng mới -> OCCUPIED
      const petIsStaying =
        existing.booking.status === BookingStatus.CHECKED_IN ||
        existing.booking.status === BookingStatus.IN_PROGRESS;

      if (newRoom && petIsStaying) {
        await tx.boardingRoom.update({
          where: { id: existing.boardingRoomId },
          data: { status: RoomStatus.AVAILABLE },
        });
        await tx.boardingRoom.update({
          where: { id: newRoom.id },
          data: { status: RoomStatus.OCCUPIED },
        });
      }

      // 5. Lưu thay đổi vào DB
      return tx.bookingBoardingRoom.update({
        where: { id },
        data: updateData,
        include: {
          boardingRoom: true,
          booking: {
            include: {
              pet: true,
              user: {
                select: {
                  id: true,
                  fullName: true,
                  email: true,
                  phoneNumber: true,
                },
              },
            },
          },
        },
      });
    });
  }

  /**
   * DELETE /api/booking-boarding-rooms/:id
   * Xóa phòng lưu trú khỏi đơn đặt lịch (Admin & Staff Only)
   */
  async remove(id: number) {
    const initial = await this.prisma.bookingBoardingRoom.findUnique({
      where: { id },
      select: { id: true, bookingId: true, boardingRoomId: true },
    });

    if (!initial) {
      throw new NotFoundException(
        `Không tìm thấy bản ghi phòng lưu trú đơn đặt lịch với ID: ${id}`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      // Khóa theo thứ tự cố định: BOOKING -> ROOM
      await acquireBookingAdvisoryLock(
        tx,
        BookingLockNamespace.BOOKING,
        initial.bookingId,
      );
      await acquireBookingAdvisoryLock(
        tx,
        BookingLockNamespace.ROOM,
        initial.boardingRoomId,
      );

      const existing = await tx.bookingBoardingRoom.findUnique({
        where: { id },
        include: {
          booking: true,
        },
      });

      if (!existing) {
        throw new NotFoundException(
          `Không tìm thấy bản ghi phòng lưu trú đơn đặt lịch với ID: ${id}`,
        );
      }

      if (
        existing.booking.status === BookingStatus.COMPLETED ||
        existing.booking.status === BookingStatus.CANCELLED ||
        existing.booking.status === BookingStatus.NO_SHOW
      ) {
        throw new BadRequestException(
          'Không thể xóa phòng khỏi đơn đặt lịch đã kết thúc',
        );
      }

      const petIsStaying =
        existing.booking.status === BookingStatus.CHECKED_IN ||
        existing.booking.status === BookingStatus.IN_PROGRESS;

      await tx.bookingBoardingRoom.delete({
        where: { id },
      });

      // Nếu thú cưng đang ở trong phòng, trả phòng về AVAILABLE trong cùng transaction
      if (petIsStaying) {
        await tx.boardingRoom.update({
          where: { id: existing.boardingRoomId },
          data: { status: RoomStatus.AVAILABLE },
        });
      }
    });

    return {
      message: `Đã xóa thành công phòng lưu trú khỏi đơn đặt lịch ID: ${id}`,
    };
  }
}
