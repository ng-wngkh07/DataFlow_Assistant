/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'domain-is-pure',
      comment: 'Domain layer (canonical types, policy, DTO schemas) must not depend on outer modules.',
      severity: 'error',
      from: { path: '^src/domain' },
      to: {
        path: '^src/(workspace|adapters|worker|profiler|planner|compiler|verifier|views|storage|edge|cli|mcp)',
      },
    },
    {
      name: 'workspace-cannot-bypass-worker',
      comment: 'UI workspace must communicate via domain contracts and worker/storage/views, never directly import compiler or verifier.',
      severity: 'error',
      from: { path: '^src/workspace' },
      to: {
        path: '^src/(compiler|verifier|adapters)',
      },
    },
    {
      name: 'views-exporters-read-only',
      comment: 'Views and exporters only read published runs and domain types; they cannot import compiler or worker state mutators.',
      severity: 'error',
      from: { path: '^src/views' },
      to: {
        path: '^src/(compiler|planner|adapters)',
      },
    },
    {
      name: 'ai-edge-isolated',
      comment: 'AI edge gateway only imports shared domain DTO schemas, never browser import/compiler/verifier/export.',
      severity: 'error',
      from: { path: '^src/edge' },
      to: {
        path: '^src/(workspace|adapters|worker|profiler|planner|compiler|verifier|views|storage|cli|mcp)',
      },
    },
    {
      name: 'cli-mcp-no-workspace',
      comment: 'Headless CLI and MCP server cannot depend on browser workspace UI layer.',
      severity: 'error',
      from: { path: '^src/(cli|mcp)' },
      to: {
        path: '^src/workspace',
      },
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.json',
    },
  },
};
