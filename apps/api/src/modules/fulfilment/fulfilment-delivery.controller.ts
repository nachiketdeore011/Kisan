import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { FulfilmentExceptionFilter } from './fulfilment-exception.filter';
import { FulfilmentService } from './fulfilment.service';
import {
  DeliveryAssignmentItemDto,
  FulfilmentErrorEnvelopeDto,
  UpdateDeliveryAssignmentStatusDto,
} from './dto/fulfilment.dto';

@ApiTags('Delivery Agent Operations')
@ApiBearerAuth('bearer')
@UseFilters(FulfilmentExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('delivery/assignments')
export class FulfilmentDeliveryController {
  constructor(private readonly fulfilmentService: FulfilmentService) {}

  @Get()
  @ApiOperation({ summary: 'List active delivery assignments assigned to the authenticated agent' })
  @ApiOkResponse({ type: [DeliveryAssignmentItemDto] })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  listMyAssignments(
    @CurrentActor() actor: AuthenticatedActor,
  ): Promise<DeliveryAssignmentItemDto[]> {
    return this.fulfilmentService.getMyDeliveryAssignments(actor);
  }

  @Patch(':assignmentId/status')
  @ApiOperation({
    summary: 'Update delivery transit status (DISPATCHED, OUT_FOR_DELIVERY) for own assignment',
  })
  @ApiOkResponse({ type: DeliveryAssignmentItemDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  updateAssignmentStatus(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('assignmentId', new ParseUUIDPipe()) assignmentId: string,
    @Body() dto: UpdateDeliveryAssignmentStatusDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<DeliveryAssignmentItemDto> {
    return this.fulfilmentService.updateMyDeliveryAssignmentStatus(
      actor,
      assignmentId,
      dto,
      correlationId,
    );
  }
}
