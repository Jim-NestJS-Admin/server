import { Injectable } from '@nestjs/common';
import { DocumentReviewService } from '../workflow/service/document-review.service.js';
import { TestEntity } from './entity/test.entity.js';
@Injectable()
export class OrderService extends DocumentReviewService<TestEntity> {
  protected readonly entity = TestEntity;
  protected readonly source = 'order/test';
  protected readonly enabledField = 'state';
  protected readonly fields = [
    { field: 'orderNo', title: '订单编码' },
    { field: 'unitPrice', title: '单价', queryable: false },
    { field: 'qty', title: '数量', numeric: true },
  ] as const;
  protected isEnabled(row: TestEntity) {
    return row.state === '1';
  }
}
