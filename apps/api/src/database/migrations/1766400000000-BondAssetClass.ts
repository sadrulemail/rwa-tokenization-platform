import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Release 1.3.0: asset class 3 (Bond) for bonds and notes with a maturity.
 *
 * The asset profile's class mirrors the deed in the asset registry, so the check widens from 0..2
 * to 0..3. PostgreSQL named the original inline check asset_profile_asset_class_check.
 */
export class BondAssetClass1766400000000 implements MigrationInterface {
  name = "BondAssetClass1766400000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE app.asset_profile
        DROP CONSTRAINT asset_profile_asset_class_check,
        ADD CONSTRAINT asset_profile_asset_class_check CHECK (asset_class BETWEEN 0 AND 3)`);
  }

  /** Fails while a bond profile exists, which is the point: those rows would break the old check. */
  async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE app.asset_profile
        DROP CONSTRAINT asset_profile_asset_class_check,
        ADD CONSTRAINT asset_profile_asset_class_check CHECK (asset_class BETWEEN 0 AND 2)`);
  }
}
