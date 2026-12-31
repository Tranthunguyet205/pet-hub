import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';

export interface JwtPayload {
  sub: number;
  email: string;
  role: string;
}

export function extractCookieValue(
  req: Request | undefined,
  cookieName: string,
): string | null {
  if (!req) return null;

  const parsedCookies = (req as Request & { cookies?: Record<string, string> })
    .cookies;
  if (parsedCookies && typeof parsedCookies[cookieName] === 'string') {
    return parsedCookies[cookieName];
  }

  const rawCookie = req.headers?.cookie;
  if (!rawCookie) return null;

  for (const part of rawCookie.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key === cookieName) {
      return decodeURIComponent(part.slice(eqIndex + 1).trim());
    }
  }
  return null;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const jwtSecret = configService.get<string>('JWT_SECRET');
    if (!jwtSecret || !jwtSecret.trim()) {
      throw new Error('JWT_SECRET chưa được cấu hình trong biến môi trường');
    }

    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: Request) => extractCookieValue(req, 'accessToken'),
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: jwtSecret,
    });
  }

  async validate(payload: JwtPayload) {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });

    if (!user || user.isDelete) {
      throw new UnauthorizedException('Tài khoản không tồn tại hoặc đã bị khóa');
    }

    const { passwordHash, ...safeUser } = user;
    return safeUser;
  }
}
