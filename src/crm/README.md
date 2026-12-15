# ORIN CRM (renderer)

UI shell plan for the ORIN CRM. Nothing is rendered yet: this folder currently
holds only the renderer-facing DTO types in `types.ts`, which mirror the API
payloads from `server/crm/types.ts`.

Product shape and V1 scope: `D:\ORIN\ORIN\docs\CRM_DATA_MODEL.md`
(section 9: objects, table/kanban, filters, record page, timeline, widgets,
connections).

## Current contents

| File | What it is |
|---|---|
| `types.ts` | DTOs for every CRM entity plus create/update request payloads and enum unions. |

## Planned shell (not built yet)

The UI shell will be wired once the CRM routes exist:

```
src/crm/
  types.ts          DTOs (exists)
  api.ts            thin fetch client over the CRM endpoints
  hooks/            list/get/mutation hooks per entity
  components/
    CrmLayout       nav: Dashboard, Pipeline, Companies, Campaigns, Inbox, Tasks, Connections
    PipelineBoard   kanban by opportunity stage (OPPORTUNITY_STAGES)
    CompanyTable    sortable/filterable table of companies and people
    RecordPage      one opportunity/company/person with its timeline
    Timeline        activities for an entity
    Widgets         funnel, ICP distribution, reply rate, deliverability, source attribution
    Connections     mail / linkedin connection status
```

## Widgets → queries

From section 10 of the data model:

| Widget | Source |
|---|---|
| Pipeline funnel | opportunities by stage |
| ICP distribution | opportunities icp_score buckets |
| Reply rate | messages direction=IN / SENT |
| Deliverability gauge | bounced / sent |
| Source attribution | opportunities.source |
| Activity heatmap | activities by hour/day |
| Recent signals | activities latest |
| Campaign performance | campaigns + messages |

## Ground rules

- No imports from `App.tsx` or `server/index.ts`; this is a self-contained slice.
- JSON columns (`tags`, `slop_flags`, `detail`, `meta`) arrive as strings and are parsed at the edge of the UI.
- Keep `types.ts` in sync with `server/crm/types.ts` until a shared package exists.
