-- Back-office staff roster (plan §06 後台角色, §10 RBAC). Admin actions verify requester/approver roles HERE,
-- not from anything the CMS asserts. Rows are managed by the Owner through a reviewed migration or SQL console.
CREATE TABLE ops.staff (
  user_id    uuid PRIMARY KEY,
  role       text NOT NULL CHECK (role IN ('OWNER', 'OPS', 'SUPPORT', 'CONTENT')),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ops.staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.staff FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ops.staff FROM PUBLIC, anon, authenticated;
CREATE POLICY api_read ON ops.staff FOR SELECT TO ka_api USING (true);
GRANT SELECT ON ops.staff TO ka_api;   -- the API can read the roster but never grant itself a role

-- one approval per approver; approvals are append-only evidence
CREATE TRIGGER approvals_append_only BEFORE UPDATE OR DELETE ON ops.action_approvals FOR EACH ROW EXECUTE FUNCTION ops.forbid_mutation();
