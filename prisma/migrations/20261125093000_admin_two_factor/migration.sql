-- Two-step sign-in for admins, off until an admin turns it on for themselves.
--
-- Every column is nullable with no default, so every existing row reads as
-- "not enrolled" and nobody is locked out by the deploy.
--
-- Table name in its exact case: the server runs MySQL with
-- lower_case_table_names=0, where `adminuser` is a different table.
ALTER TABLE `AdminUser` ADD COLUMN `totpSecret` TEXT NULL;

-- The switch and the audit date in one. NULL means off.
ALTER TABLE `AdminUser` ADD COLUMN `totpEnabledAt` DATETIME(3) NULL;

-- The last 30-second step accepted, so a code cannot be replayed inside the
-- ninety seconds it stays valid.
ALTER TABLE `AdminUser` ADD COLUMN `totpLastStep` INTEGER NULL;

-- SHA-256 of each unused recovery code, as a JSON array.
ALTER TABLE `AdminUser` ADD COLUMN `totpRecoveryCodes` TEXT NULL;
