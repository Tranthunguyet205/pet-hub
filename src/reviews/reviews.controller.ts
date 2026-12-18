import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateReviewDto } from './dto/create-review.dto';
import { QueryReviewDto } from './dto/query-review.dto';
import { ReviewsService } from './reviews.service';

@ApiTags('Reviews')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  /**
   * POST /api/reviews
   * Chủ nuôi đánh giá đơn đã hoàn thành (OWNER)
   */
  @Post()
  @Roles(Role.OWNER)
  @ApiOperation({
    summary: 'Đánh giá đơn đã hoàn thành (Owner)',
    description: 'Chỉ đánh giá được đơn của chính mình, đã COMPLETED, mỗi đơn 1 lần.',
  })
  @ApiResponse({ status: 201, description: 'Đánh giá vừa tạo.' })
  @ApiResponse({ status: 400, description: 'Đơn chưa hoàn thành.' })
  @ApiResponse({ status: 403, description: 'Không phải đơn của mình.' })
  @ApiResponse({ status: 409, description: 'Đơn đã được đánh giá.' })
  create(@Request() req: any, @Body() dto: CreateReviewDto) {
    return this.reviewsService.create(req.user.id, dto);
  }

  /**
   * GET /api/reviews/stats
   * Thống kê đánh giá (ADMIN)
   */
  @Get('stats')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Thống kê đánh giá (Admin)',
    description:
      'Điểm trung bình, tổng số, phân bố 1-5 sao, xếp hạng theo dịch vụ và theo nhân viên.',
  })
  @ApiResponse({ status: 200, description: 'Số liệu thống kê đánh giá.' })
  getStats() {
    return this.reviewsService.getStats();
  }

  /**
   * GET /api/reviews
   * Danh sách đánh giá (ADMIN: tất cả, STAFF: đơn mình làm, OWNER: của mình)
   */
  @Get()
  @Roles(Role.ADMIN, Role.STAFF, Role.OWNER)
  @ApiOperation({
    summary: 'Danh sách đánh giá',
    description:
      'ADMIN xem tất cả, STAFF xem đánh giá các đơn mình tham gia, OWNER xem đánh giá của mình. ' +
      'Kèm `summary.averageRating` theo cùng bộ lọc.',
  })
  @ApiResponse({ status: 200, description: 'Danh sách đánh giá + phân trang.' })
  findAll(@Request() req: any, @Query() query: QueryReviewDto) {
    return this.reviewsService.findAll(req.user.id, req.user.role, query);
  }

  /**
   * DELETE /api/reviews/:id
   * Ẩn đánh giá (ADMIN)
   */
  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Ẩn đánh giá (Admin)' })
  @ApiParam({ name: 'id', description: 'ID đánh giá', example: 1 })
  @ApiResponse({ status: 200, description: 'Đã ẩn đánh giá.' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy đánh giá.' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.reviewsService.remove(id);
  }
}
