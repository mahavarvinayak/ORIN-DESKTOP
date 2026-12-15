import { useMemo, useState } from "react";

import { ErrorState } from "../components/ErrorState";
import { FilterBar } from "../components/FilterBar";
import { LoadingBlock } from "../components/LoadingBlock";
import { PageHeader } from "../components/PageHeader";
import { Timeline, type TimelineItem } from "../components/Timeline";
import { useCrmList } from "../hooks/useCrmList";
import { activityTimelineItem, summarizeActivityDetail } from "../lib/activity";
import { withDemoFallback } from "../lib/demo";
import { sampleActivities } from "../lib/fixtures";
import { humanizeStatus } from "../lib/statusTones";

export function ActivitiesPage() {
  const list = useCrmList("activities");
  const activities = withDemoFallback(list.items, sampleActivities);
  const [search, setSearch] = useState("");
  const [entityTypes, setEntityTypes] = useState<ReadonlySet<string>>(() => new Set());

  const entityTypeOptions = useMemo(
    () => Array.from(new Set(activities.map((activity) => activity.entity_type))).sort(),
    [activities],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return activities.filter((activity) => {
      const detail = summarizeActivityDetail(activity.detail);
      const matchesSearch =
        needle.length === 0 ||
        activity.type.toLowerCase().includes(needle) ||
        activity.entity_type.toLowerCase().includes(needle) ||
        detail.toLowerCase().includes(needle);
      const matchesEntity =
        entityTypes.size === 0 || entityTypes.has(activity.entity_type);
      return matchesSearch && matchesEntity;
    });
  }, [activities, search, entityTypes]);

  const items: readonly TimelineItem[] = rows.map(activityTimelineItem);

  const clearFilters = () => {
    setSearch("");
    setEntityTypes(new Set());
  };

  const toggleEntityType = (entityType: string) => {
    setEntityTypes((current) => {
      const next = new Set(current);
      if (next.has(entityType)) next.delete(entityType);
      else next.add(entityType);
      return next;
    });
  };

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Activities"
        description="Everything that happened across companies, people, opportunities and messages."
        meta={<span>{rows.length} events</span>}
      />

      <div className="p-4 min-[1100px]:p-6">
        <div className="overflow-hidden rounded-xl border border-hairline bg-card">
          <FilterBar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search activity…"
            filters={entityTypeOptions.map((entityType) => ({
              id: entityType,
              label: humanizeStatus(entityType),
              active: entityTypes.has(entityType),
            }))}
            onFilterToggle={toggleEntityType}
            onClear={search.length > 0 || entityTypes.size > 0 ? clearFilters : undefined}
          />

          <div className="p-4">
            {list.status === "loading" ? (
              <LoadingBlock compact />
            ) : list.error ? (
              <ErrorState compact message={list.error.message} onRetry={list.refresh} />
            ) : (
              <Timeline
                items={items}
                emptyTitle="No activity matches"
                emptyDescription="Adjust the search or clear the entity filters."
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
