import { HttpException, type HttpStatus } from '@nestjs/common';

export class AppException extends HttpException {
  override readonly errorCode: string;

  constructor(message: string, status: HttpStatus, errorCode: string) {
    super(message, status, { errorCode });
    this.errorCode = errorCode;
  }
}
