CREATE TABLE IF NOT EXISTS staff_users (
  id uuid PRIMARY KEY,
  username varchar(80) UNIQUE NOT NULL CHECK (username = lower(username)),
  name varchar(120) NOT NULL,
  password_hash text NOT NULL,
  role varchar(20) NOT NULL CHECK (role IN ('owner','manager','cashier','waiter','kitchen','store')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
