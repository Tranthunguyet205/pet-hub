import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module';
import { ChatbotController } from './chatbot.controller';
import { ChatbotService } from './chatbot.service';
import { ChatbotToolsService } from './chatbot-tools.service';

@Module({
  imports: [ConfigModule, PrismaModule],
  controllers: [ChatbotController],
  providers: [ChatbotService, ChatbotToolsService],
  exports: [ChatbotService],
})
export class ChatbotModule {}
