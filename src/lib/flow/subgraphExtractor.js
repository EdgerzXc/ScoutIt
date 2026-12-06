import { MASTER_FLOW_NODES, MASTER_FLOW_EDGES } from '../../data/masterFlowGraphData.js';
import * as logic from './subgraphLogic.js';

export { WORKFLOW_DEFINITIONS, LINEAR_GUIDE_DEFINITIONS, getLinearGuide, resolveContextualGuide, exportSubgraphJSON } from './subgraphLogic.js';
export const getRoleSubgraph = (role, nodes = MASTER_FLOW_NODES, edges = MASTER_FLOW_EDGES) => logic.getRoleSubgraph(role, nodes, edges);
export const getWorkflowSubgraph = (key, nodes = MASTER_FLOW_NODES, edges = MASTER_FLOW_EDGES) => logic.getWorkflowSubgraph(key, nodes, edges);
export const getRAGKnowledgeExport = (nodes = MASTER_FLOW_NODES, edges = MASTER_FLOW_EDGES) => logic.getRAGKnowledgeExport(nodes, edges);
export const getAtomicRAGChunks = (nodes = MASTER_FLOW_NODES, edges = MASTER_FLOW_EDGES, options = {}) => logic.getAtomicRAGChunks(nodes, edges, options);
