import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Release 1.2.0: Bangladesh investor profile and asset details.
 *
 * KYC applications gain residency (resident, NRB, foreign), the parents' names, mobile number,
 * permanent address, division and district, e-TIN with the proof-of-return declaration, BO account,
 * nominees, a PEP self-declaration and the withholding-tax category set on approval. Personal fields
 * are encrypted like the rest of the application (columns ending in _enc).
 *
 * Asset profiles gain Bangla text, Shariah details and the property record (mouza, khatian, dag).
 */
export class BangladeshProfile1765100000000 implements MigrationInterface {
  name = "BangladeshProfile1765100000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE app.kyc_application
        ADD COLUMN residency             varchar(8),
        ADD COLUMN father_name_enc       text,
        ADD COLUMN mother_name_enc       text,
        ADD COLUMN mobile_enc            text,
        ADD COLUMN occupation            varchar(40),
        ADD COLUMN permanent_address_enc text,
        ADD COLUMN division              varchar(24),
        ADD COLUMN district              varchar(24),
        ADD COLUMN tin_enc               text,
        ADD COLUMN tin_fingerprint       char(64),
        ADD COLUMN return_filed          boolean NOT NULL DEFAULT false,
        ADD COLUMN bo_account_enc        text,
        ADD COLUMN nominees_enc          text,
        ADD COLUMN pep_declared          boolean NOT NULL DEFAULT false,
        ADD COLUMN tax_category          smallint CHECK (tax_category BETWEEN 0 AND 7)`);
    // Applications made before 1.2.0: residents of Bangladesh are residents, everyone else foreign.
    await q.query(`
      UPDATE app.kyc_application
         SET residency = CASE WHEN country_alpha2 = 'BD' THEN 'RESIDENT' ELSE 'FOREIGN' END
       WHERE residency IS NULL`);
    await q.query(`
      ALTER TABLE app.kyc_application
        ALTER COLUMN residency SET NOT NULL,
        ADD CONSTRAINT kyc_application_residency_check CHECK (residency IN ('RESIDENT','NRB','FOREIGN'))`);
    await q.query(`CREATE INDEX kyc_application_tin_idx ON app.kyc_application (tin_fingerprint)`);

    await q.query(`
      ALTER TABLE app.asset_profile
        ADD COLUMN name_bn        varchar(160),
        ADD COLUMN location_bn    varchar(200),
        ADD COLUMN description_bn text,
        ADD COLUMN highlights_bn  jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN shariah        jsonb,
        ADD COLUMN property       jsonb`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE app.asset_profile
        DROP COLUMN name_bn, DROP COLUMN location_bn, DROP COLUMN description_bn,
        DROP COLUMN highlights_bn, DROP COLUMN shariah, DROP COLUMN property`);
    await q.query(`DROP INDEX IF EXISTS app.kyc_application_tin_idx`);
    await q.query(`
      ALTER TABLE app.kyc_application
        DROP CONSTRAINT kyc_application_residency_check,
        DROP COLUMN residency, DROP COLUMN father_name_enc, DROP COLUMN mother_name_enc,
        DROP COLUMN mobile_enc, DROP COLUMN occupation, DROP COLUMN permanent_address_enc,
        DROP COLUMN division, DROP COLUMN district, DROP COLUMN tin_enc, DROP COLUMN tin_fingerprint,
        DROP COLUMN return_filed, DROP COLUMN bo_account_enc, DROP COLUMN nominees_enc,
        DROP COLUMN pep_declared, DROP COLUMN tax_category`);
  }
}
