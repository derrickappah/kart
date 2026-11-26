import { handleAdminPaystackWithdrawal } from '@/lib/adminWithdrawalPayout';

export async function POST(request) {
  return handleAdminPaystackWithdrawal(request, { isRetry: false });
}
