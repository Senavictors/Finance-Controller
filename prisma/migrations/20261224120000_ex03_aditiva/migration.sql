-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "merchants" ADD COLUMN     "default_category_locked" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "applied_rule_id" TEXT,
ADD COLUMN     "match_candidates" JSONB,
ADD COLUMN     "review_snoozed_until" TIMESTAMP(3),
ADD COLUMN     "transfer_candidates" JSONB;

-- AlterTable
ALTER TABLE "rules" ADD COLUMN     "rejections" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "import_batches" ADD COLUMN     "ambiguous_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "merge_log" JSONB,
ADD COLUMN     "merged_manual_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "transfer_pair_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "import_mappings" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "mapping" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "import_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goal_contributions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "goal_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "transaction_id" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "goal_contributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "scope" VARCHAR(50) NOT NULL,
    "key" VARCHAR(200) NOT NULL,
    "result_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "import_mappings_account_id_key" ON "import_mappings"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_mappings_user_id_account_id_key" ON "import_mappings"("user_id", "account_id");

-- CreateIndex
CREATE INDEX "goal_contributions_user_id_goal_id_date_idx" ON "goal_contributions"("user_id", "goal_id", "date" DESC);

-- CreateIndex
CREATE INDEX "goal_contributions_goal_id_idx" ON "goal_contributions"("goal_id");

-- CreateIndex
CREATE INDEX "goal_contributions_transaction_id_idx" ON "goal_contributions"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_user_id_scope_key_key" ON "idempotency_keys"("user_id", "scope", "key");

-- CreateIndex
CREATE INDEX "transactions_user_id_review_review_snoozed_until_idx" ON "transactions"("user_id", "review", "review_snoozed_until");

-- CreateIndex
CREATE INDEX "transactions_applied_rule_id_idx" ON "transactions"("applied_rule_id");

-- CreateIndex
CREATE INDEX "rules_user_id_stage_is_active_priority_idx" ON "rules"("user_id", "stage", "is_active", "priority");

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_applied_rule_id_fkey" FOREIGN KEY ("applied_rule_id") REFERENCES "rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_mappings" ADD CONSTRAINT "import_mappings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_mappings" ADD CONSTRAINT "import_mappings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goal_contributions" ADD CONSTRAINT "goal_contributions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goal_contributions" ADD CONSTRAINT "goal_contributions_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goal_contributions" ADD CONSTRAINT "goal_contributions_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- CHECK constraints (SQL manual; o Prisma não modela CHECK). Tabela nova, sem dados.
ALTER TABLE "goal_contributions" ADD CONSTRAINT "goal_contributions_amount_nonzero" CHECK ("amount_cents" <> 0);
