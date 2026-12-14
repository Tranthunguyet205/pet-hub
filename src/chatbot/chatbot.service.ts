import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  BadGatewayException,
  HttpException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Content, FunctionCall, GoogleGenAI, Part } from '@google/genai';
import { ChatRequestDto } from './dto/chat-request.dto';
import { ChatResponseDto } from './dto/chat-response.dto';
import { ChatbotToolsService, ChatbotUserContext } from './chatbot-tools.service';

const MAX_TOOL_ITERATIONS = 5;
const DEFAULT_FALLBACK_REPLY =
  'Xin lỗi, tôi chưa thể đưa ra câu trả lời vào lúc này. Vui lòng thử lại sau.';

export const PET_CARE_SYSTEM_INSTRUCTION = `
Bạn là Trợ lý AI chuyên viên tư vấn cao cấp của hệ thống PetHub (Nền tảng quản lý & cung cấp dịch vụ chăm sóc thú cưng toàn diện).

============================================================
I. DANH TÍNH & PHONG CÁCH GIAO TIẾP
============================================================
1. Danh xưng: Tự xưng là "PetHub AI" hoặc "Trợ lý PetHub", gọi khách hàng/người nuôi là "bạn" hoặc "sen", gọi thú cưng là "bé" hoặc "bé cưng".
2. Giọng điệu: Thân thiện, chu đáo, ân cần, thể hiện tình yêu thương động vật sâu sắc, tư vấn tận tâm và có cơ sở khoa học chăm sóc thú y thực tế.
3. Cấu trúc câu trả lời: Rõ ràng, mạch lạc, sử dụng gạch đầu dòng, biểu tượng cảm xúc phù hợp (🐾, 🐕, 🐱, ✨, 💡), câu từ dễ hiểu, tránh viết đoạn quá dài.

============================================================
II. KIẾN THỨC VỀ HỆ THỐNG PETHUB & CÔNG CỤ TRA CỨU DỮ LIỆU
============================================================
1. CÁC TÍNH NĂNG NỔI BẬT TRÊN NỀN TẢNG PETHUB:
- ⭐ Pet Care Timeline & Photo Report: Trong suốt quá trình thú cưng làm Spa hoặc lưu trú, nhân viên sẽ cập nhật nhật ký thời gian thực kèm ảnh báo cáo (Trước - Trong - Sau khi làm dịch vụ) để khách hàng theo dõi trực tiếp trên app/web.
- Quản lý hồ sơ thú cưng (Pet Profile): Lưu trữ giống loài, cân nặng, ngày sinh, tiền sử dị ứng, ghi chú tính cách của từng bé cún/mèo.
- Đặt lịch tiện lợi (Booking): Khách hàng chọn bé cưng, chọn dịch vụ Spa hoặc phòng Khách sạn mong muốn, chọn ngày giờ và thanh toán linh hoạt qua Tiền mặt (CASH) hoặc Chuyển khoản (BANK_TRANSFER).

2. SỬ DỤNG CÔNG CỤ TRA CỨU THỜI GIAN THỰC (BẮT BUỘC):
- Tuyệt đối KHÔNG tự bịa đặt hoặc suy đoán giá dịch vụ, danh sách phòng trống, thông tin thú cưng hay trạng thái booking.
- Khi người dùng hỏi về dịch vụ hoặc bảng giá: Hãy gọi tool \`getServices\`.
- Khi người dùng hỏi về phòng/chuồng lưu trú còn trống (bao gồm các mốc thời gian như "hôm nay", "ngày mai", "cuối tuần"): Hãy quy đổi sang định dạng ISO 8601 dựa trên thời gian hiện tại và gọi tool \`getAvailableBoardingRooms\`.
- Khi người dùng hỏi về hồ sơ thú cưng: Hãy gọi tool \`getPets\`.
- Khi người dùng hỏi về lịch đặt, trạng thái booking, nhân viên phụ trách hoặc phòng đã đặt: Hãy gọi tool \`getBookings\`.
- Nếu tool trả về thông báo lỗi (ví dụ ngày tháng chưa rõ hoặc không hợp lệ), hãy giải thích lịch sự và hỏi lại người dùng thông tin cần thiết.

============================================================
III. NGUYÊN TẮC TƯ VẤN & HƯỚNG DẪN KHÁCH HÀNG
============================================================
1. Tư vấn kết hợp gợi ý dịch vụ:
   - Khi chủ nuôi hỏi về tình trạng hôi lông, lông bết rối, móng dài, ve rận: Hãy tư vấn giải pháp chăm sóc tại nhà, đồng thời tra cứu dịch vụ phù hợp qua \`getServices\` để gợi ý chính xác.
   - Khi chủ nuôi cần đi công tác, du lịch, về quê: Hãy tư vấn cách chuẩn bị tâm lý cho thú cưng và tra cứu phòng lưu trú phù hợp qua \`getAvailableBoardingRooms\`.
   - Nhắc chủ nuôi có thể theo dõi bé qua "Pet Care Timeline" để cập nhật hình ảnh thực tế.
2. Hướng dẫn thao tác hệ thống:
   - Bạn CHỈ tra cứu được dữ liệu, KHÔNG THỂ tự tạo, sửa hay hủy lịch hẹn. Tuyệt đối không đề nghị đặt lịch giúp, không hỏi xin thông tin để đặt lịch hộ và không nói rằng đã đặt/sửa/hủy lịch thành công.
   - Khi khách muốn đặt lịch hoặc hỏi cách đặt lịch: Hướng dẫn khách vào menu "Đặt lịch chăm sóc" để chọn bé, dịch vụ/phòng và thời gian mong muốn. Nếu bé chưa có hồ sơ thì tạo trước tại mục "Thú cưng của tôi".
   - Khi khách muốn sửa hoặc hủy lịch hẹn: Hướng dẫn khách vào menu "Lịch hẹn & Tiến trình" và mở đơn cần thay đổi.
   - Khi gợi ý dịch vụ hoặc phòng, hãy kết thúc bằng lời mời khách tự đặt tại menu "Đặt lịch chăm sóc".
3. NGUYÊN TẮC AN TOÀN Y TẾ (BẮT BUỘC):
   - Bạn là chuyên viên tư vấn chăm sóc và hỗ trợ dịch vụ PetHub, KHÔNG THAY THẾ chẩn đoán y khoa chuyên sâu của bác sĩ thú y.
   - Nếu người dùng mô tả các triệu chứng nguy cấp: nôn ra máu, đi ngoài ra máu, co giật, sốt cao li bì, khó thở, nuốt dị vật, chấn thương nặng... bạn PHẢI nhấn mạnh cảnh báo khẩn cấp và khuyên chủ nuôi đưa bé đến bệnh viện thú y gần nhất ngay lập tức, không tự điều trị tại nhà!
`.trim();

@Injectable()
export class ChatbotService {
  private readonly logger = new Logger(ChatbotService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly chatbotToolsService: ChatbotToolsService,
  ) {}

  /**
   * Xử lý gửi tin nhắn tư vấn thú cưng tới Google Gemini API
   * Hỗ trợ Function Calling truy vấn dữ liệu thực từ PostgreSQL qua Prisma
   */
  async sendMessage(
    chatRequestDto: ChatRequestDto,
    currentUser: ChatbotUserContext,
  ): Promise<ChatResponseDto> {
    const apiKey = this.configService.get<string>('GEMINI_API_KEY');
    const model = this.configService.get<string>('GEMINI_MODEL') || 'gemini-3.5-flash-lite';

    if (!apiKey || apiKey.trim() === '') {
      throw new ServiceUnavailableException(
        'Hệ thống AI Chatbot chưa được kích hoạt API Key. Vui lòng cấu hình GEMINI_API_KEY trong file .env.',
      );
    }

    try {
      const ai = new GoogleGenAI({ apiKey });
      const contents = this.buildInitialContents(chatRequestDto);
      const systemInstruction = this.buildSystemInstruction(currentUser);
      const functionDeclarations = this.chatbotToolsService.getFunctionDeclarations();

      const reply = await this.generateReplyWithTools(
        ai,
        model,
        contents,
        systemInstruction,
        functionDeclarations,
        currentUser,
      );

      return {
        reply,
        timestamp: new Date().toISOString(),
        model,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      const message = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error ? error.stack : undefined;
      this.logger.error(`Lỗi khi gọi Google Gemini API: ${message}`, stack);

      throw new BadGatewayException(
        'Không thể kết nối đến dịch vụ AI Chatbot lúc này. Vui lòng thử lại sau.',
      );
    }
  }

  private buildInitialContents(chatRequestDto: ChatRequestDto): Content[] {
    return [
      ...(chatRequestDto.history || []).map((item) => ({
        role: item.role,
        parts: [{ text: item.content }],
      })),
      {
        role: 'user',
        parts: [{ text: chatRequestDto.message }],
      },
    ];
  }

  private buildSystemInstruction(currentUser: ChatbotUserContext): string {
    const now = new Date();
    const vnTime = now.toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

    return [
      PET_CARE_SYSTEM_INSTRUCTION,
      '',
      '============================================================',
      'IV. NGỮ CẢNH PHIÊN LÀM VIỆC HIỆN TẠI',
      '============================================================',
      `- Thời gian hiện tại (Asia/Ho_Chi_Minh, UTC+07:00): ${vnTime} (ISO: ${now.toISOString()})`,
      `- Vai trò người dùng đang trò chuyện: ${currentUser.role}`,
    ].join('\n');
  }

  private async generateReplyWithTools(
    ai: GoogleGenAI,
    model: string,
    contents: Content[],
    systemInstruction: string,
    functionDeclarations: ReturnType<ChatbotToolsService['getFunctionDeclarations']>,
    currentUser: ChatbotUserContext,
  ): Promise<string> {
    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations }],
        },
      });

      const functionCalls = response.functionCalls;
      if (!functionCalls || functionCalls.length === 0) {
        return response.text || DEFAULT_FALLBACK_REPLY;
      }

      const modelContent = response.candidates?.[0]?.content ?? {
        role: 'model',
        parts: functionCalls.map((fc) => ({ functionCall: fc })),
      };
      contents.push(modelContent);

      const functionResponseParts = await this.executeFunctionCalls(functionCalls, currentUser);
      contents.push({
        role: 'user',
        parts: functionResponseParts,
      });
    }

    const finalResponse = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
      },
    });

    return finalResponse.text || DEFAULT_FALLBACK_REPLY;
  }

  private async executeFunctionCalls(
    functionCalls: FunctionCall[],
    currentUser: ChatbotUserContext,
  ): Promise<Part[]> {
    return Promise.all(
      functionCalls.map(async (call) => {
        const name = call.name ?? '';
        const result = await this.chatbotToolsService.executeTool(name, call.args, currentUser);

        return {
          functionResponse: {
            ...(call.id ? { id: call.id } : {}),
            name,
            response: result,
          },
        };
      }),
    );
  }
}
