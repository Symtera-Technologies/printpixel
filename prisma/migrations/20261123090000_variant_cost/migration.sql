-- Cost price, so margin can be reported.
--
-- Nullable, not DEFAULT 0: null means "not recorded" and is excluded from
-- margin, where 0 would be read as a free item and report a 100% margin on
-- every product whose cost nobody has entered yet.
ALTER TABLE `ProductVariant` ADD COLUMN `costMinor` INTEGER NULL;

-- The cost as it was at the moment of sale, snapshotted like unitPriceMinor.
-- Editing a variant's cost must not restate the margin of orders already
-- placed, which is exactly what reading through to the variant would do.
ALTER TABLE `OrderItem` ADD COLUMN `unitCostMinor` INTEGER NULL;
