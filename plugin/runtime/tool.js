'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
const governance_contract_1 = require("./governance-contract");
module.exports = {
    name: 'governance',
    description: 'Repository governance: read status/README and resume approved work. ' +
        'For Git collaboration call git_status first; git_create allocates coordinator/worker branch ' +
        'and worktree before a writing delegate; git_diff supplies review snapshot; ' +
        'git_commit requires expectedDiff; git_verify binds actual test evidence to expectedHead; ' +
        'git_integrate merges a verified worker into its coordinator only. Set delegate cwd explicitly. ' +
        'No auto host spawning, main merge, push, reset or stash. ' +
        'State workflow remains start/progress/verify/close with knowledge summary. ' +
        'Tests and approvals are caller-attested. See plugin README.',
    risk: 'high',
    schema: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
            action: {
                type: 'string',
                enum: Object.keys(governance_contract_1.targets)
            },
            operation: { type: 'string', description: 'Super Agent: snapshot (input.compact=true), knowledge (input.files), plan, architecture, limits, advance (temporary read-only Task), reserve (local), bind (delegationId), report, review, retry, block, cancel, replan, unknown, reconcile, deliver. Legacy receipts only: collect, receive. Read super-agent/protocol.md.' },
            input: { type: 'object', description: 'Engineering data, not authority. All mutations require latest expectedRevision.' },
            expectedRevision: {
                type: 'string',
                description: 'Revision from project_snapshot for project data, or architecture_design_snapshot for design drafts. Binds workspace, STATE and reviewed data.'
            },
            expectedDraft: { type: 'string', description: 'Exact draftId from the explicitly started architecture design draft; required by architecture_design_save. Stop if the draft was replaced.' },
            title: { type: 'string' },
            description: { type: 'string' },
            blocker: { type: 'string' },
            gitTaskId: { type: 'string' },
            architectureImpact: { type: 'string', enum: ['unassessed', 'none', 'affects'], description: 'Work-item architecture impact. Mark explicit architecture changes as affects; omitted updates preserve the current value.' },
            checkSources: { type: 'boolean', description: 'Explicitly check architecture source fingerprints in project_snapshot. Default false: preserve the graph without scanning source.' },
            stage: { type: 'string', enum: ['todo', 'doing', 'done'] },
            position: { type: 'integer', minimum: 0 },
            proposal: {
                type: 'object',
                required: ['title', 'document', 'nodes', 'edges'],
                properties: {
                    title: { type: 'string' },
                    document: { type: 'string', description: 'Design intent and authoritative managed ASCII text block. Node boxes [id]/title and [from] -- label --> [to] determine canvas structure; nodes supply descriptions/files. Invalid ASCII is rejected, never overwritten by stale JSON. Without a block, legacy nodes/edges seed one. Not implementation evidence.' },
                    nodes: { type: 'array', items: { type: 'object', required: ['id', 'title', 'description', 'files'], properties: {
                                id: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, files: { type: 'array', items: { type: 'string' } }
                            } } },
                    edges: { type: 'array', items: { type: 'object', required: ['from', 'to', 'label'], properties: {
                                from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' }
                            } } }
                }
            },
            graph: {
                type: 'object',
                required: ['title', 'source', 'nodes', 'edges', 'fingerprints'],
                properties: {
                    title: { type: 'string' },
                    source: {
                        type: 'string',
                        description: 'Describe the inspected sources and analysis limits.'
                    },
                    nodes: {
                        type: 'array',
                        items: {
                            type: 'object',
                            required: ['id', 'title', 'description', 'files'],
                            properties: {
                                id: { type: 'string' },
                                title: { type: 'string' },
                                description: { type: 'string' },
                                files: { type: 'array', items: { type: 'string' } }
                            }
                        }
                    },
                    edges: {
                        type: 'array',
                        items: {
                            type: 'object',
                            required: ['from', 'to', 'label'],
                            properties: {
                                from: { type: 'string' },
                                to: { type: 'string' },
                                label: { type: 'string' }
                            }
                        }
                    },
                    fingerprints: {
                        type: 'object',
                        additionalProperties: { type: 'string' },
                        description: 'Exact hashes returned by architecture_sources for all referenced files.'
                    }
                }
            },
            id: { type: 'string' },
            goal: { type: 'string' },
            criteria: { type: 'array', items: { type: 'string' } },
            owner: {
                type: 'string',
                description: 'Agent/task owner label; not an authenticated identity.'
            },
            role: { type: 'string', enum: ['coordinator', 'worker'] },
            directMain: { type: 'boolean', description: 'git_create only. With explicit project approval, register the coordinator on clean primary main without creating a branch. No workers, merges or push. Default false.' },
            parent: { type: 'string', description: 'Coordinator task id for workers.' },
            allowedPaths: {
                type: 'array',
                items: { type: 'string' },
                description: 'Exact relative files or directory prefixes ending in /. No globs. Worker scope must fit coordinator scope.'
            },
            expectedHead: {
                type: 'string',
                description: 'Exact reviewed base/current/target commit SHA.'
            },
            expectedDiff: {
                type: 'string',
                description: 'snapshot from git_diff; required by git_commit.'
            },
            source: { type: 'string', description: 'Worker task id to integrate.' },
            sourceHead: { type: 'string', description: 'Exact verified worker SHA.' },
            message: { type: 'string', description: 'Git commit message.' },
            scope: { type: 'array', items: { type: 'string' } },
            constraints: { type: 'array', items: { type: 'string' } },
            knowledge: {
                type: 'string',
                description: 'For close: required concise summary of usage documentation updates or why none are needed; notes are optional.'
            },
            current: { type: 'string' },
            next: { type: 'array', items: { type: 'string' } },
            blocked: { type: 'array', items: { type: 'string' } },
            layer: { type: 'string', enum: [...governance_contract_1.layers] },
            reason: { type: 'string' },
            files: { type: 'array', items: { type: 'string' } },
            passed: { type: 'boolean' },
            accepted: { type: 'array', items: { type: 'boolean' } },
            evidence: { type: 'string' },
            diffReview: { type: 'string' },
            delta: { type: 'string' },
            features: {
                type: 'object',
                properties: {
                    files: { type: 'integer', minimum: 0 },
                    modules: { type: 'integer', minimum: 0 },
                    research: { type: 'boolean' },
                    architecture: { type: 'boolean' },
                    interfaceChange: { type: 'boolean' },
                    unknownCause: { type: 'boolean' },
                    debugging: { type: 'boolean' }
                }
            },
            decisions: {
                type: 'object',
                required: [...governance_contract_1.decisionKeys],
                properties: Object.fromEntries(governance_contract_1.decisionKeys.map((k) => [
                    k,
                    {
                        type: 'object',
                        required: ['changed', 'reason'],
                        properties: {
                            changed: { type: 'boolean' },
                            reason: { type: 'string' },
                            path: { type: 'string' }
                        }
                    }
                ]))
            }
        }
    }
};
