/**
 * Model-facing Kanban tools. These definitions use the raw DSH ToolDefinition
 * shape so the plugin needs no runtime imports from the host installation;
 * every tool delegates to the same KanbanService as the browser UI.
 */

const REVISION_PROPERTY = {
  type: 'string',
  description: 'Optional revision token returned by a previous Kanban call. Pass it to avoid overwriting concurrent edits; on conflict, re-read and retry.',
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: true,
}

function jsonOutput() {
  return {
    schema: OUTPUT_SCHEMA,
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  }
}

function sessionIdOf(exec) {
  const id = exec?.agent?.session?.id
  if (typeof id !== 'string' || id.length === 0) {
    const error = new Error('Kanban tools require an active agent Session')
    error.code = 'WORKDIR_UNAVAILABLE'
    throw error
  }
  return id
}

export function createKanbanTools(service) {
  return [
    {
      name: 'kanban_list_cards',
      description: 'List cards on the current Session working directory\'s project Kanban board as compact summaries (description bodies omitted). Use kanban_get_card for a full card. Columns are defined by the board: the default five are Todo, 正在做, 待验收, 完成, Backlog with ids todo, doing, review, done, backlog, and users may add, rename or archive columns. The response lists the current column ids and counts. Priorities are integers 0-100, where 0 is highest. Archived cards are hidden unless includeArchived is true.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', description: 'Only return cards in this column id (from the board columns).' },
          parentId: { type: 'string', description: 'Only return direct children of this card id.' },
          query: { type: 'string', description: 'Case-insensitive title or id substring filter.' },
          includeArchived: { type: 'boolean', description: 'Include archived cards. Defaults to false.' },
        },
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.listCards(sessionIdOf(exec), args ?? {})
      },
    },
    {
      name: 'kanban_get_card',
      description: 'Read one Kanban card in full, including its Markdown description, direct children, prerequisites, cards that depend on it, and unmet dependencies.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Card id such as K-7F3A2C.' },
        },
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.getCard(sessionIdOf(exec), args ?? {})
      },
    },
    {
      name: 'kanban_create_card',
      description: 'Create a Kanban card on the current Session working directory\'s board. Returns the server-generated card id, warnings, and the new revision. Dates are optional YYYY-MM-DD calendar dates. Priority is an integer 0-100 (0 highest, default 50). Tags are optional short strings (at most 20, each at most 24 characters; leading # is stripped). New cards default to the todo column and are placed at the top.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['title'],
        properties: {
          title: { type: 'string', description: 'Card title, 1-200 characters.' },
          description: { type: 'string', description: 'Optional Markdown description.' },
          status: { type: 'string', description: 'Initial column id from the board columns; defaults to todo when present, otherwise the first column.' },
          priority: { type: 'integer', minimum: 0, maximum: 100, description: 'Integer 0-100; 0 is highest priority. Defaults to 50.' },
          parentId: { type: 'string', description: 'Optional parent card id on the same board.' },
          startDate: { type: ['string', 'null'], description: 'Optional YYYY-MM-DD start date.' },
          endDate: { type: ['string', 'null'], description: 'Optional YYYY-MM-DD end date; must not be before startDate.' },
          dependsOn: { type: 'array', items: { type: 'string' }, description: 'Optional prerequisite card ids that should finish first.' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags, e.g. ["bug", "UI"]; at most 20 unique tags, each up to 24 characters.' },
          expectedRevision: REVISION_PROPERTY,
        },
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.createCard(sessionIdOf(exec), args ?? {})
      },
    },
    {
      name: 'kanban_update_card',
      description: 'Update a card\'s editable fields (title, Markdown description, priority, startDate, endDate, parentId, dependsOn, tags). This tool does not move cards between columns and cannot edit ids, childIds, timestamps, or archived cards. Use null to clear an optional date or parentId; pass the complete desired dependsOn or tags array. Returns warnings and the new revision.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'changes'],
        properties: {
          id: { type: 'string', description: 'Card id such as K-7F3A2C.' },
          changes: {
            type: 'object',
            additionalProperties: false,
            description: 'Editable fields to update; provide at least one.',
            properties: {
              title: { type: 'string', description: 'New title, 1-200 characters.' },
              description: { type: 'string', description: 'New Markdown description; use an empty string to clear it.' },
              priority: { type: 'integer', minimum: 0, maximum: 100, description: 'Integer 0-100; 0 is highest.' },
              parentId: { type: ['string', 'null'], description: 'Parent card id, or null to make the card top-level.' },
              startDate: { type: ['string', 'null'], description: 'YYYY-MM-DD, or null to clear.' },
              endDate: { type: ['string', 'null'], description: 'YYYY-MM-DD, or null to clear.' },
              dependsOn: { type: 'array', items: { type: 'string' }, description: 'Complete replacement list of prerequisite card ids.' },
              tags: { type: 'array', items: { type: 'string' }, description: 'Complete replacement list of tags; use [] to clear. Leading # is stripped; duplicates (case-insensitive) are rejected.' },
            },
          },
          expectedRevision: REVISION_PROPERTY,
        },
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.updateCard(sessionIdOf(exec), args ?? {})
      },
    },
    {
      name: 'kanban_move_card',
      description: 'Move a card to another column or reorder it. position defaults to "top" and also accepts "bottom", "before:<cardId>", or "after:<cardId>" (the target id must be an active card in the destination column). Moving a parent into done is rejected while active subcards are unfinished, unless completeChildren is true. Unfinished prerequisites produce warnings, not a block. Returns warnings and the new revision.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'status'],
        properties: {
          id: { type: 'string', description: 'Card id to move.' },
          status: { type: 'string', description: 'Destination column id from the board columns.' },
          position: { type: 'string', description: 'Optional placement: "top" (default), "bottom", "before:<cardId>", or "after:<cardId>".' },
          completeChildren: { type: 'boolean', description: 'When moving into done, explicitly complete all unfinished active descendants first. Defaults to false.' },
          expectedRevision: REVISION_PROPERTY,
        },
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.moveCard(sessionIdOf(exec), args ?? {})
      },
    },
    {
      name: 'kanban_archive_card',
      description: 'Archive (reversible soft delete) an active card by setting archived to true, or restore an archived card with archived false. Archiving is refused while active subcards or active referencing cards exist. Restoring is refused while its parent or any prerequisite is archived. Permanent deletion is not available to agents. Returns the card, warnings, and the new revision.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'archived'],
        properties: {
          id: { type: 'string', description: 'Card id.' },
          archived: { type: 'boolean', description: 'true to archive, false to restore.' },
          expectedRevision: REVISION_PROPERTY,
        },
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.archiveCard(sessionIdOf(exec), args ?? {})
      },
    },
  ]
}
