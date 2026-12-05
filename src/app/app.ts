import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PaymentTransferComponent } from './components/payment-transfer/payment-transfer.component';

@Component({
  selector: 'app-root',
  imports: [PaymentTransferComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-payment-transfer />`,
})
export class App {}
