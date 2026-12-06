import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MASTER_FLOW_NODES } from '../src/data/masterFlowGraphData.js';
import { BROWSER_JOURNEYS } from '../src/lib/flow/generateBrowserJourneys.js';

export function browserFlowRoutes(nodes) {
  return nodes.filter((node) => node.domain !== 'admin'
    && (node.actorRoles || node.roles || []).some((role) => !['staff', 'admin'].includes(role))).flatMap((node) => {
    const routes = [node.route, ...(Array.isArray(node.routes) ? node.routes : [])];
    const identity = {
      id: node.id,
      canonicalId: node.canonicalId || null,
      domain: node.domain || 'core',
      actorRoles: node.actorRoles || node.roles || [],
    };
    const publicRoutes = [...new Set(routes)].filter((route) => typeof route === 'string'
      && route.startsWith('/') && !/^\/(?:api|admin)(?:\/|$)/.test(route));
    return publicRoutes.length ? publicRoutes.map((route) => ({ ...identity, route })) : [identity];
  });
}

export function writeBrowserFlow() {
  const outputs = { browserJourneys: BROWSER_JOURNEYS, browserFlowRoutes: browserFlowRoutes(MASTER_FLOW_NODES) };
  for (const [name, value] of Object.entries(outputs)) {
    fs.writeFileSync(new URL(`../src/data/flow/${name}.json`, import.meta.url), `${JSON.stringify(value, null, 2)}\n`);
  }
  console.log('Updated public journey and route projections.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) writeBrowserFlow();
