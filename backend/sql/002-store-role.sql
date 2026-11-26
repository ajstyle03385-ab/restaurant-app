-- Adds the store keeper role to existing installations (safe to run more than once).
ALTER TABLE staff_users DROP CONSTRAINT IF EXISTS staff_users_role_check;
ALTER TABLE staff_users ADD CONSTRAINT staff_users_role_check
  CHECK (role IN ('owner','manager','cashier','waiter','kitchen','store'));
