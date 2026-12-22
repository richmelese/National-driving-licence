import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit';
import { DataCryptoService } from './data-crypto.service';
import { NotificationsService } from './notifications.service';
import { NumberingService } from './numbering.service';
import { StorageService } from './storage.service';

@Global()
@Module({
  providers: [AuditService, NumberingService, DataCryptoService, NotificationsService, StorageService],
  exports: [AuditService, NumberingService, DataCryptoService, NotificationsService, StorageService],
})
export class CommonModule {}
