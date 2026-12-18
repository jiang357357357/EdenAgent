export const projectsSchema = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    account_key TEXT NOT NULL,
    name TEXT NOT NULL,
    workspace_root TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX projects_account ON projects(account_key, created_at, id);
  CREATE TABLE session_projects (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id)
  );
  CREATE INDEX session_projects_project ON session_projects(project_id);
`
