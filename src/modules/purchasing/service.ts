import { Injectable } from '@nestjs/common';
import { DocumentReviewService } from '../workflow/service/document-review.service.js';
import { SupplierEntity } from './entity/supplier.entity.js';
@Injectable()
export class SupplierService extends DocumentReviewService<SupplierEntity> {
  protected readonly entity = SupplierEntity;
  protected readonly source = 'purchasing/supplier';
  protected readonly enabledField = 'enabled';
  protected readonly fields = [{ field: 'name', title: '供应商名称' }] as const;
  protected isEnabled(row: SupplierEntity) {
    return row.enabled;
  }
}
