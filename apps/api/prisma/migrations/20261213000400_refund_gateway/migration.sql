-- Refunds returned by the payment gateway itself (SnappPay cancel/update).
ALTER TYPE "RefundDestination" ADD VALUE 'GATEWAY';
