-- Two more login roles: the cashier (an employee's access) and the founder (the director's rights).
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'cashier';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'founder';
