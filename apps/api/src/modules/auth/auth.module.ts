import { Module } from '@nestjs/common';
import { NotificationModule } from '../notifications/notification.module';
import { AuthController } from './auth.controller';
import { AuthOtpService } from './auth-otp.service';
import { AuthService } from './auth.service';
import { AuthSessionService } from './auth-session.service';
import { CustomerAccountService } from './customer-account.service';
import { MeController } from './me.controller';

@Module({
  imports: [NotificationModule],
  controllers: [AuthController, MeController],
  providers: [AuthOtpService, AuthSessionService, AuthService, CustomerAccountService],
  exports: [AuthOtpService, AuthSessionService, AuthService, CustomerAccountService],
})
export class AuthModule {}
