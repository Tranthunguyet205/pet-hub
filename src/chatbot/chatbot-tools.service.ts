import { Injectable, Logger } from '@nestjs/common';
import { FunctionDeclaration, Type } from '@google/genai';
import { BookingStatus, Prisma, Role, RoomStatus, ServiceCategory } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface ChatbotUserContext {
  id: number;
  role: Role | string;
}

const MAX_RESULTS = 20;
const ACTIVE_BOOKING_STATUSES: BookingStatus[] = [
  BookingStatus.PENDING,
  BookingStatus.CONFIRMED,
  BookingStatus.IN_PROGRESS,
];

@Injectable()
export class ChatbotToolsService {
  private readonly logger = new Logger(ChatbotToolsService.name);

  constructor(private readonly prisma: PrismaService) {}

  getFunctionDeclarations(): FunctionDeclaration[] {
    return [
      {
        name: 'getServices',
        description:
          'Lấy danh sách các dịch vụ chăm sóc thú cưng (Spa/Grooming và Boarding Care) đang hoạt động trên PetHub kèm giá và thời lượng.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            category: {
              type: Type.STRING,
              enum: Object.values(ServiceCategory),
              description: 'Tùy chọn lọc theo danh mục dịch vụ (ServiceCategory).',
            },
          },
        },
      },
      {
        name: 'getAvailableBoardingRooms',
        description:
          'Lấy danh sách phòng/chuồng lưu trú đang trống (AVAILABLE). Nếu có checkInDate và checkOutDate, tự động loại trừ các phòng đã có lịch đặt trùng khoảng thời gian này.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            checkInDate: {
              type: Type.STRING,
              description:
                'Ngày/giờ nhận phòng dự kiến theo chuẩn ISO 8601 (ví dụ: 2026-12-04T09:00:00+07:00 hoặc 2026-12-04).',
            },
            checkOutDate: {
              type: Type.STRING,
              description:
                'Ngày/giờ trả phòng dự kiến theo chuẩn ISO 8601 (ví dụ: 2026-12-06T17:00:00+07:00 hoặc 2026-12-06).',
            },
          },
        },
      },
      {
        name: 'getPets',
        description:
          'Tra cứu hồ sơ thú cưng. Với chủ nuôi (OWNER), luôn chỉ trả về thú cưng của chính người dùng đang đăng nhập. Với ADMIN/STAFF, có thể lọc theo tên thú cưng hoặc từ khóa khách hàng.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            petName: {
              type: Type.STRING,
              description: 'Tên thú cưng cần tìm (tìm kiếm gần đúng, không phân biệt hoa thường).',
            },
            customerKeyword: {
              type: Type.STRING,
              description:
                'Từ khóa tên, email hoặc số điện thoại khách hàng (chỉ áp dụng cho ADMIN/STAFF).',
            },
          },
        },
      },
      {
        name: 'getBookings',
        description:
          'Tra cứu thông tin lịch đặt dịch vụ/lưu trú (booking) kèm thú cưng, dịch vụ đã đặt, nhân viên phụ trách và phòng lưu trú. Với OWNER, luôn chỉ trả về booking của chính mình.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            status: {
              type: Type.STRING,
              enum: Object.values(BookingStatus),
              description: 'Tùy chọn lọc theo trạng thái booking.',
            },
            bookingId: {
              type: Type.INTEGER,
              description: 'Tùy chọn lọc theo mã booking cụ thể.',
            },
            petName: {
              type: Type.STRING,
              description: 'Tên thú cưng cần lọc (tìm kiếm gần đúng).',
            },
            customerKeyword: {
              type: Type.STRING,
              description:
                'Từ khóa tên, email hoặc số điện thoại khách hàng (chỉ áp dụng cho ADMIN/STAFF).',
            },
          },
        },
      },
    ];
  }

  async executeTool(
    name: string,
    args: Record<string, unknown> | undefined,
    currentUser: ChatbotUserContext,
  ): Promise<Record<string, unknown>> {
    const safeArgs = args ?? {};

    try {
      switch (name) {
        case 'getServices':
          return await this.getServices(safeArgs);
        case 'getAvailableBoardingRooms':
          return await this.getAvailableBoardingRooms(safeArgs);
        case 'getPets':
          return await this.getPets(safeArgs, currentUser);
        case 'getBookings':
          return await this.getBookings(safeArgs, currentUser);
        default:
          return { error: `Unknown tool: ${name}` };
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Error executing chatbot tool "${name}": ${message}`);
      return { error: `Không thể truy vấn dữ liệu cho công cụ ${name}.` };
    }
  }

  private async getServices(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const category = this.getStringArg(args, 'category');
    const validCategories = Object.values(ServiceCategory) as string[];

    if (category && !validCategories.includes(category)) {
      return {
        error: `Danh mục dịch vụ không hợp lệ: "${category}". Giá trị hợp lệ: ${validCategories.join(', ')}.`,
      };
    }

    const services = await this.prisma.service.findMany({
      where: {
        isDelete: false,
        ...(category ? { category: category as ServiceCategory } : {}),
      },
      select: {
        id: true,
        name: true,
        category: true,
        description: true,
        durationMinutes: true,
        basePrice: true,
      },
      orderBy: [{ category: 'asc' }, { id: 'asc' }],
    });

    return { count: services.length, services };
  }

  private async getAvailableBoardingRooms(
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const checkInStr = this.getStringArg(args, 'checkInDate');
    const checkOutStr = this.getStringArg(args, 'checkOutDate');

    if ((checkInStr && !checkOutStr) || (!checkInStr && checkOutStr)) {
      return {
        error:
          'Cần cung cấp đầy đủ cả checkInDate và checkOutDate để kiểm tra phòng trống theo khoảng thời gian.',
      };
    }

    let dateRange: { checkIn: Date; checkOut: Date } | null = null;
    if (checkInStr && checkOutStr) {
      const checkIn = new Date(checkInStr);
      const checkOut = new Date(checkOutStr);

      if (Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) {
        return {
          error:
            'Định dạng checkInDate hoặc checkOutDate không hợp lệ. Vui lòng sử dụng chuẩn ISO 8601 (ví dụ: 2026-12-04T09:00:00+07:00).',
        };
      }

      if (checkOut <= checkIn) {
        return { error: 'checkOutDate phải lớn hơn checkInDate.' };
      }

      dateRange = { checkIn, checkOut };
    }

    const rooms = await this.prisma.boardingRoom.findMany({
      where: {
        isDelete: false,
        status: RoomStatus.AVAILABLE,
        ...(dateRange
          ? {
              bookingBoardingRooms: {
                none: {
                  booking: {
                    isDelete: false,
                    status: { in: ACTIVE_BOOKING_STATUSES },
                    expectedCheckInDate: { lt: dateRange.checkOut },
                    expectedCheckOutDate: { gt: dateRange.checkIn },
                  },
                },
              },
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        description: true,
        pricePerNight: true,
        status: true,
      },
      orderBy: { id: 'asc' },
    });

    return {
      count: rooms.length,
      ...(dateRange
        ? {
            checkInDate: dateRange.checkIn.toISOString(),
            checkOutDate: dateRange.checkOut.toISOString(),
          }
        : {}),
      rooms,
    };
  }

  private async getPets(
    args: Record<string, unknown>,
    currentUser: ChatbotUserContext,
  ): Promise<Record<string, unknown>> {
    const petName = this.getStringArg(args, 'petName');
    const customerKeyword = this.getStringArg(args, 'customerKeyword');
    const isPrivileged = this.isStaffOrAdmin(currentUser.role);

    const where: Prisma.PetWhereInput = {
      isDelete: false,
      ...(isPrivileged
        ? customerKeyword
          ? { user: this.buildCustomerKeywordFilter(customerKeyword) }
          : {}
        : { userId: currentUser.id }),
      ...(petName ? { name: { contains: petName, mode: 'insensitive' } } : {}),
    };

    const pets = await this.prisma.pet.findMany({
      where,
      take: MAX_RESULTS,
      orderBy: { id: 'desc' },
      select: {
        id: true,
        name: true,
        species: true,
        breed: true,
        gender: true,
        birthDate: true,
        weight: true,
        allergyNotes: true,
        specialNotes: true,
        ...(isPrivileged ? { user: { select: this.safeCustomerSelect() } } : {}),
      },
    });

    return { count: pets.length, pets };
  }

  private async getBookings(
    args: Record<string, unknown>,
    currentUser: ChatbotUserContext,
  ): Promise<Record<string, unknown>> {
    const status = this.getStringArg(args, 'status');
    const validStatuses = Object.values(BookingStatus) as string[];

    if (status && !validStatuses.includes(status)) {
      return {
        error: `Trạng thái booking không hợp lệ: "${status}". Giá trị hợp lệ: ${validStatuses.join(', ')}.`,
      };
    }

    const rawBookingId = args.bookingId;
    let bookingId: number | undefined;
    if (rawBookingId !== undefined && rawBookingId !== null) {
      const parsed = typeof rawBookingId === 'number' ? rawBookingId : Number(rawBookingId);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return { error: 'bookingId phải là số nguyên dương.' };
      }
      bookingId = parsed;
    }

    const petName = this.getStringArg(args, 'petName');
    const customerKeyword = this.getStringArg(args, 'customerKeyword');
    const isPrivileged = this.isStaffOrAdmin(currentUser.role);

    const where: Prisma.BookingWhereInput = {
      isDelete: false,
      ...(isPrivileged
        ? customerKeyword
          ? { user: this.buildCustomerKeywordFilter(customerKeyword) }
          : {}
        : { userId: currentUser.id }),
      ...(bookingId ? { id: bookingId } : {}),
      ...(status ? { status: status as BookingStatus } : {}),
      ...(petName
        ? {
            pet: {
              isDelete: false,
              name: { contains: petName, mode: 'insensitive' },
            },
          }
        : {}),
    };

    const bookings = await this.prisma.booking.findMany({
      where,
      take: MAX_RESULTS,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        bookingType: true,
        status: true,
        expectedCheckInDate: true,
        expectedCheckOutDate: true,
        createdAt: true,
        pet: {
          select: {
            id: true,
            name: true,
            species: true,
            breed: true,
          },
        },
        ...(isPrivileged ? { user: { select: this.safeCustomerSelect() } } : {}),
        bookingServices: {
          select: {
            id: true,
            status: true,
            price: true,
            actualStartTime: true,
            actualEndTime: true,
            service: {
              select: {
                id: true,
                name: true,
                category: true,
              },
            },
            staff: {
              select: {
                id: true,
                fullName: true,
                specialty: true,
              },
            },
          },
        },
        bookingBoardingRoom: {
          select: {
            id: true,
            pricePerNight: true,
            boardingRoom: {
              select: {
                id: true,
                name: true,
                status: true,
              },
            },
          },
        },
      },
    });

    return { count: bookings.length, bookings };
  }

  private isStaffOrAdmin(role: Role | string): boolean {
    return role === Role.ADMIN || role === Role.STAFF;
  }

  private getStringArg(args: Record<string, unknown>, key: string): string | undefined {
    const value = args[key];
    if (typeof value !== 'string') {
      return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  private buildCustomerKeywordFilter(keyword: string): Prisma.UserWhereInput {
    return {
      isDelete: false,
      OR: [
        { fullName: { contains: keyword, mode: 'insensitive' } },
        { email: { contains: keyword, mode: 'insensitive' } },
        { phoneNumber: { contains: keyword, mode: 'insensitive' } },
      ],
    };
  }

  private safeCustomerSelect() {
    return {
      id: true,
      fullName: true,
      email: true,
      phoneNumber: true,
    } as const;
  }
}
