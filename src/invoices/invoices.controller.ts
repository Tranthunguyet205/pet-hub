import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { QueryInvoiceDto } from './dto/query-invoice.dto';
import { UpdatePaymentDto } from './dto/update-payment.dto';
import { InvoicesService } from './invoices.service';

@ApiTags('Invoices')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoicesService: InvoicesService) {}

  /**
   * GET /api/invoices
   * Danh sách hóa đơn (ADMIN, STAFF xem tất cả; OWNER chỉ xem của mình)
   */
  @Get()
  @Roles(Role.ADMIN, Role.STAFF, Role.OWNER)
  @ApiOperation({
    summary: 'Danh sách hóa đơn',
    description:
      'Mỗi đơn đặt lịch đã COMPLETED là một hóa đơn. Kèm `summary` tổng số tiền ' +
      'đã thu / chưa thu / đã hoàn theo cùng bộ lọc (không tính phân trang và paymentStatus).',
  })
  @ApiResponse({ status: 200, description: 'Danh sách hóa đơn + tổng hợp + phân trang.' })
  findAll(@Request() req: any, @Query() query: QueryInvoiceDto) {
    return this.invoicesService.findAll(req.user.id, req.user.role, query);
  }

  /**
   * GET /api/invoices/:bookingId
   * Chi tiết hóa đơn của một đơn đặt lịch
   */
  @Get(':bookingId')
  @Roles(Role.ADMIN, Role.STAFF, Role.OWNER)
  @ApiOperation({ summary: 'Chi tiết hóa đơn theo ID đơn đặt lịch' })
  @ApiParam({ name: 'bookingId', description: 'ID đơn đặt lịch', example: 1 })
  @ApiResponse({ status: 200, description: 'Hóa đơn kèm danh sách dòng tiền.' })
  @ApiResponse({ status: 400, description: 'Đơn chưa hoàn thành nên chưa có hóa đơn.' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy đơn đặt lịch.' })
  findOne(@Request() req: any, @Param('bookingId', ParseIntPipe) bookingId: number) {
    return this.invoicesService.findOne(bookingId, req.user.id, req.user.role);
  }

  /**
   * PATCH /api/invoices/:bookingId/payment
   * Ghi nhận thanh toán / hoàn tiền (ADMIN, STAFF)
   */
  @Patch(':bookingId/payment')
  @Roles(Role.ADMIN, Role.STAFF)
  @ApiOperation({
    summary: 'Ghi nhận thanh toán hoặc hoàn tiền (Admin, Staff)',
    description:
      'UNPAID -> PAID (bắt buộc paymentMethod) hoặc PAID -> REFUNDED. Đơn đã hoàn tiền ' +
      'không còn được tính vào doanh thu.',
  })
  @ApiParam({ name: 'bookingId', description: 'ID đơn đặt lịch', example: 1 })
  @ApiResponse({ status: 200, description: 'Hóa đơn sau khi cập nhật.' })
  @ApiResponse({ status: 400, description: 'Chuyển trạng thái thanh toán không hợp lệ.' })
  @ApiResponse({ status: 409, description: 'Trạng thái vừa bị người khác cập nhật.' })
  updatePayment(
    @Request() req: any,
    @Param('bookingId', ParseIntPipe) bookingId: number,
    @Body() dto: UpdatePaymentDto,
  ) {
    return this.invoicesService.updatePayment(bookingId, dto, req.user.id, req.user.role);
  }
}
