import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class CreateAiConversationDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;
}

export class SendAiMessageDto {
  @IsString()
  @Length(1, 1500)
  content!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;
}
