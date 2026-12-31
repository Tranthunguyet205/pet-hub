import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from 'class-validator';
import { Role } from '@prisma/client';
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MIN_LENGTH_MESSAGE,
  PASSWORD_STRENGTH_MESSAGE,
  PASSWORD_STRENGTH_REGEX,
} from '../../common/validators/password-policy';

export class CreateUserDto {
  @ApiProperty({
    description: 'Địa chỉ email người dùng',
    example: 'staff.nguyen@pethub.com',
  })
  @IsEmail({}, { message: 'Email không đúng định dạng' })
  @IsNotEmpty({ message: 'Email không được để trống' })
  email: string;

  @ApiProperty({
    description:
      'Mật khẩu khởi tạo (tối thiểu 8 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt)',
    example: 'StaffPassword123@',
    minLength: PASSWORD_MIN_LENGTH,
  })
  @IsString({ message: 'Mật khẩu phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Mật khẩu không được để trống' })
  @MinLength(PASSWORD_MIN_LENGTH, { message: PASSWORD_MIN_LENGTH_MESSAGE })
  @Matches(PASSWORD_STRENGTH_REGEX, { message: PASSWORD_STRENGTH_MESSAGE })
  password: string;

  @ApiProperty({
    description: 'Họ và tên đầy đủ',
    example: 'Nguyễn Văn An',
  })
  @IsString({ message: 'Họ và tên phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Họ và tên không được để trống' })
  fullName: string;

  @ApiPropertyOptional({
    description: 'Số điện thoại liên hệ',
    example: '0912345678',
  })
  @IsString({ message: 'Số điện thoại phải là chuỗi ký tự' })
  @IsOptional()
  phoneNumber?: string;

  @ApiPropertyOptional({
    description: 'Vai trò người dùng trong hệ thống',
    enum: Role,
    default: Role.OWNER,
    example: Role.STAFF,
  })
  @IsEnum(Role, { message: 'Vai trò phải là ADMIN, STAFF hoặc OWNER' })
  @IsOptional()
  role?: Role;

  @ApiPropertyOptional({
    description: 'Chuyên môn của người dùng',
    example: 'Thú y',
  })
  @IsString({ message: 'Chuyên môn phải là chuỗi ký tự' })
  @IsOptional()
  specialty?: string;

  @ApiPropertyOptional({
    type: 'string',
    format: 'binary',
    description: 'Tệp ảnh đại diện (avatar)',
  })
  @IsOptional()
  avatar?: any;
}
