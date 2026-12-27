-- CreateTable
CREATE TABLE "refund_allocations" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "refund_id" TEXT NOT NULL,
    "expense_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refund_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "refund_allocations_user_id_idx" ON "refund_allocations"("user_id");

-- CreateIndex
CREATE INDEX "refund_allocations_expense_id_idx" ON "refund_allocations"("expense_id");

-- CreateIndex
CREATE UNIQUE INDEX "refund_allocations_refund_id_expense_id_key" ON "refund_allocations"("refund_id", "expense_id");

-- AddForeignKey
ALTER TABLE "refund_allocations" ADD CONSTRAINT "refund_allocations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_allocations" ADD CONSTRAINT "refund_allocations_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_allocations" ADD CONSTRAINT "refund_allocations_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CHECK constraints (SQL manual; o Prisma não modela CHECK). Tabela nova, sem dados.
ALTER TABLE "refund_allocations" ADD CONSTRAINT "refund_allocations_amount_positive" CHECK ("amount_cents" > 0);
