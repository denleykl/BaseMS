"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { apiFetch, ApiClientError } from "@/lib/api-client";
import { formatKes, parseWholeAmount } from "@/lib/money";
import { formText, Modal, useAction, useToast } from "../client";
import { Badge, Button, buttonClass, controlClass, DateText, EmptyState, Field, Notice, PageHeader, StatusBadge, TableFrame, TextField } from "../ui";

interface RecordRow {
  id: string;
  code: string;
  title: string;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  summary: string | null;
  amountKes: number | null;
  tags: string[];
  updatedAt: Date | string;
}
interface ImportResult {
  dryRun: boolean;
  totalRows: number;
  created: number;
  errors: Array<{ line: number; field: string; message: string }>;
  errorReportCsv: string | null;
}
type BulkAction = "activate" | "draft" | "archive" | "restore";

export interface RecordsViewProps {
  organizationId: string;
  timeZone: string;
  records: RecordRow[];
  total: number;
  tags: string[];
  filter: { search: string; status: string; tag: string; archived: boolean };
  startNew: boolean;
  allow: Record<"create" | "update" | "archive" | "restore" | "import" | "export", boolean>;
  csvEnabled: boolean;
  children: ReactNode;
}

const CSV_OFF = "CSV import and export is not part of this plan";

export function RecordsView(props: RecordsViewProps) {
  const { organizationId, records, filter, allow, tags, csvEnabled, timeZone } = props;
  const base = `/api/workspaces/${organizationId}/records`;
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const bulk = useAction();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<RecordRow | "new" | null>(props.startNew && allow.create ? "new" : null);
  const [importing, setImporting] = useState(false);

  // Rows from another page or filter never stay selected.
  const picked = records.filter((row) => selected.has(row.id)).map((row) => row.id);
  const filtered = Boolean(filter.search || filter.status || filter.tag || filter.archived);

  function query(next: Partial<RecordsViewProps["filter"]>): string {
    const merged = { ...filter, ...next };
    const params = new URLSearchParams();
    if (merged.search) params.set("search", merged.search);
    if (merged.status && !merged.archived) params.set("status", merged.status);
    if (merged.tag) params.set("tag", merged.tag);
    if (merged.archived) params.set("archived", "only");
    return params.toString();
  }
  const apply = (next: Partial<RecordsViewProps["filter"]>) => {
    const text = query(next);
    router.push(text ? `${pathname}?${text}` : pathname);
  };
  const closeEditor = () => {
    setEditing(null);
    if (props.startNew) router.replace(pathname);
  };

  function runBulk(action: BulkAction) {
    void bulk.run(
      () => apiFetch<{ updated: number; skipped: Array<{ reason: string }> }>(`${base}/bulk`, { method: "POST", body: { ids: picked, action } }),
      {
        onSuccess: ({ updated, skipped }) => {
          setSelected(new Set());
          toast(skipped.length === 0 ? `${updated} changed` : `${updated} changed, ${skipped.length} skipped: ${skipped[0]?.reason}`);
        },
      },
    );
  }
  const single = (row: RecordRow, action: "archive" | "restore") =>
    void bulk.run(
      () => (action === "archive" ? apiFetch(`${base}/${row.id}`, { method: "DELETE" }) : apiFetch(`${base}/${row.id}/restore`, { method: "POST" })),
      { onSuccess: () => toast(action === "archive" ? `${row.code} archived` : `${row.code} restored as a draft`) },
    );

  const selectable = allow.update || allow.archive;
  const exportHref = `${base}/export${query({}) ? `?${query({})}` : ""}`;
  return (
    <>
      <PageHeader
        title="Records"
        actions={
          <>
            {allow.export ? (
              csvEnabled ? <a className={buttonClass("secondary")} href={exportHref} download>Export CSV</a> : <Button tone="secondary" disabled title={CSV_OFF}>Export CSV</Button>
            ) : null}
            {allow.import ? <Button tone="secondary" disabled={!csvEnabled} title={csvEnabled ? undefined : CSV_OFF} onClick={() => setImporting(true)}>Import CSV</Button> : null}
            {allow.create ? <Button onClick={() => setEditing("new")}>Add record</Button> : null}
          </>
        }
      />
      <form
        role="search"
        className="mb-4 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          apply({ search: formText(new FormData(event.currentTarget), "search") });
        }}
      >
        <div className="flex min-w-0 grow basis-64 gap-2">
          <input key={filter.search} type="search" name="search" aria-label="Search records" placeholder="Search code, title, or summary" defaultValue={filter.search} className={controlClass} />
          <Button type="submit" tone="secondary">Search</Button>
        </div>
        <select aria-label="Status" value={filter.archived ? "ARCHIVED" : filter.status} onChange={(event) => apply(event.target.value === "ARCHIVED" ? { archived: true, status: "" } : { archived: false, status: event.target.value })} className={`${controlClass} w-auto!`}>
          <option value="">All current</option>
          <option value="DRAFT">Drafts</option>
          <option value="ACTIVE">Active</option>
          <option value="ARCHIVED">Archived</option>
        </select>
        {tags.length > 0 || filter.tag ? (
          <select aria-label="Tag" value={filter.tag} onChange={(event) => apply({ tag: event.target.value })} className={`${controlClass} w-auto!`}>
            <option value="">Any tag</option>
            {[...new Set([...tags, ...(filter.tag ? [filter.tag] : [])])].map((tag) => <option key={tag}>{tag}</option>)}
          </select>
        ) : null}
        {filtered ? <Button tone="quiet" onClick={() => router.push(pathname)}>Clear filters</Button> : null}
      </form>

      {bulk.error ? <div className="mb-4"><Notice tone="bad" role="alert">{bulk.error}</Notice></div> : null}
      {picked.length > 0 ? (
        <div role="toolbar" aria-label="Actions for selected records" className="sticky top-16 z-10 mb-4 flex flex-wrap items-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-white">
          <span className="mr-auto">{picked.length} selected</span>
          {filter.archived ? (
            allow.restore ? <Button small tone="secondary" pending={bulk.pending} onClick={() => runBulk("restore")}>Restore</Button> : null
          ) : (
            <>
              {allow.update ? <Button small tone="secondary" disabled={bulk.pending} onClick={() => runBulk("activate")}>Make active</Button> : null}
              {allow.update ? <Button small tone="secondary" disabled={bulk.pending} onClick={() => runBulk("draft")}>Move to draft</Button> : null}
              {allow.archive ? <Button small tone="secondary" disabled={bulk.pending} onClick={() => runBulk("archive")}>Archive</Button> : null}
            </>
          )}
          <button type="button" className="rounded-md px-2 py-1 underline underline-offset-3" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      ) : null}

      {records.length === 0 ? (
        filtered ? (
          <EmptyState title="No records match" action={<Button tone="secondary" onClick={() => router.push(pathname)}>Clear filters</Button>}>
            {filter.archived ? "Nothing has been archived with these filters." : "Try fewer words or another status."}
          </EmptyState>
        ) : (
          <EmptyState title="Add your first record" action={allow.create ? <Button onClick={() => setEditing("new")}>Add record</Button> : undefined}>
            {allow.create ? "Add one by hand, or import a CSV file to bring in many at once." : "Nobody has added a record yet."}
          </EmptyState>
        )
      ) : (
        <TableFrame label="Records">
          <thead>
            <tr>
              {selectable ? (
                <th className="w-10">
                  <input
                    type="checkbox"
                    aria-label="Select all on this page"
                    className="size-4 accent-brand"
                    checked={picked.length === records.length}
                    onChange={(event) => setSelected(event.target.checked ? new Set(records.map((row) => row.id)) : new Set())}
                  />
                </th>
              ) : null}
              <th>Code</th>
              <th>Title</th>
              <th>Status</th>
              <th className="text-right!">Amount</th>
              <th>Tags</th>
              <th>Updated</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {records.map((row) => (
              <tr key={row.id} className={selected.has(row.id) ? "bg-brand/6" : undefined}>
                {selectable ? (
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.code}`}
                      className="size-4 accent-brand"
                      checked={selected.has(row.id)}
                      onChange={(event) => {
                        const next = new Set(selected);
                        if (event.target.checked) next.add(row.id);
                        else next.delete(row.id);
                        setSelected(next);
                      }}
                    />
                  </td>
                ) : null}
                <td className="font-medium whitespace-nowrap">{row.code}</td>
                <td className="max-w-60 min-w-44">
                  <span className="block">{row.title}</span>
                  {row.summary ? <span className="line-clamp-1 text-sm text-muted">{row.summary}</span> : null}
                </td>
                <td><StatusBadge status={row.status} /></td>
                <td className="text-right whitespace-nowrap">{row.amountKes === null ? <span className="text-muted">None</span> : formatKes(row.amountKes)}</td>
                <td><span className="flex max-w-40 flex-wrap gap-1">{row.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</span></td>
                <td className="text-muted"><DateText value={row.updatedAt} timeZone={timeZone} /></td>
                <td>
                  <span className="flex justify-end gap-1">
                    {row.status === "ARCHIVED" ? (
                      allow.restore ? <Button small tone="quiet" disabled={bulk.pending} onClick={() => single(row, "restore")}>Restore</Button> : null
                    ) : (
                      <>
                        {allow.update ? <Button small tone="quiet" aria-label={`Edit ${row.code}`} onClick={() => setEditing(row)}>Edit</Button> : null}
                        {allow.archive ? <Button small tone="quiet" aria-label={`Archive ${row.code}`} disabled={bulk.pending} onClick={() => single(row, "archive")}>Archive</Button> : null}
                      </>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      )}
      {props.children}

      <Modal variant="drawer" open={editing !== null} onClose={closeEditor} title={editing === "new" || editing === null ? "Add record" : `Edit ${editing.code}`}>
        <RecordForm record={editing === "new" ? null : editing} base={base} onDone={(message) => { closeEditor(); toast(message); }} onCancel={closeEditor} />
      </Modal>
      <Modal variant="wide" open={importing} onClose={() => setImporting(false)} title="Import records from CSV">
        <ImportForm base={base} onDone={(message) => { setImporting(false); toast(message); }} />
      </Modal>
    </>
  );
}

function RecordForm({ record, base, onDone, onCancel }: { record: RecordRow | null; base: string; onDone: (message: string) => void; onCancel: () => void }) {
  const action = useAction();
  const [amountError, setAmountError] = useState<string | undefined>();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amountText = formText(form, "amountKes");
    const amountKes = amountText ? parseWholeAmount(amountText) : null;
    if (amountText && amountKes === null) {
      setAmountError("Use a whole number of shillings, such as 2500.");
      return;
    }
    setAmountError(undefined);
    const body = {
      code: formText(form, "code"),
      title: formText(form, "title"),
      status: formText(form, "status"),
      summary: formText(form, "summary") || null,
      amountKes,
      tags: formText(form, "tags").split(",").map((tag) => tag.trim()).filter(Boolean),
    };
    void action.run(
      () => (record ? apiFetch(`${base}/${record.id}`, { method: "PATCH", body }) : apiFetch(base, { method: "POST", body })),
      { onSuccess: () => onDone(record ? "Changes saved" : `${body.code.toUpperCase()} added`) },
    );
  }

  return (
    <form method="post" onSubmit={submit} className="grid gap-5">
      <TextField id="code" label="Code" required maxLength={40} defaultValue={record?.code} placeholder="REC-0001" error={action.fields.code} hint="Unique in this workspace." />
      <TextField id="title" label="Title" required maxLength={160} defaultValue={record?.title} error={action.fields.title} />
      <Field label="Status" htmlFor="status" error={action.fields.status}>
        <select id="status" name="status" defaultValue={record?.status ?? "DRAFT"} className={controlClass}>
          <option value="DRAFT">Draft</option>
          <option value="ACTIVE">Active</option>
        </select>
      </Field>
      <TextField id="amountKes" label="Amount in KES (optional)" inputMode="numeric" defaultValue={record?.amountKes ?? ""} placeholder="2,500" error={amountError ?? action.fields.amountKes} hint="Whole shillings, no cents." />
      <TextField id="tags" label="Tags (optional)" defaultValue={record?.tags.join(", ")} placeholder="north, priority" error={action.fields.tags} hint="Separate tags with commas." />
      <Field label="Summary (optional)" htmlFor="summary" error={action.fields.summary}>
        <textarea id="summary" name="summary" rows={4} maxLength={2000} defaultValue={record?.summary ?? ""} className={controlClass} />
      </Field>
      {action.error ? <Notice tone="bad" role="alert">{action.error}</Notice> : null}
      <div className="flex justify-end gap-2">
        <Button tone="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" pending={action.pending}>{record ? "Save changes" : "Add record"}</Button>
      </div>
    </form>
  );
}

function ImportForm({ base, onDone }: { base: string; onDone: (message: string) => void }) {
  const action = useAction();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  function send(text: string, dryRun: boolean) {
    setResult(null);
    void action.run(
      async () => {
        try {
          return await apiFetch<ImportResult>(`${base}/import`, { method: "POST", body: { csv: text, dryRun } });
        } catch (error) {
          // 422 carries the per-row report: an answer to show, not a failure.
          if (error instanceof ApiClientError && error.status === 422) return error.payload as ImportResult;
          throw error;
        }
      },
      {
        refresh: !dryRun,
        onSuccess: (report) => {
          setResult(report);
          if (!dryRun && report.errors.length === 0) onDone(`${report.created} records imported`);
        },
      },
    );
  }
  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    const text = await chosen.text();
    setFile({ name: chosen.name, text });
    send(text, true);
  }
  function downloadReport(csv: string) {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "rows-to-fix.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  const ready = file !== null && result !== null && result.errors.length === 0;
  return (
    <div className="grid gap-5">
      <p className="text-muted">
        The first row names the columns. <code className="font-mono text-ink">code</code> and <code className="font-mono text-ink">title</code> are required;{" "}
        <code className="font-mono text-ink">status</code>, <code className="font-mono text-ink">summary</code>, <code className="font-mono text-ink">amountKes</code>, and <code className="font-mono text-ink">tags</code> (separated by semicolons) are optional. Up to 1,000 rows.
      </p>
      <Field label="CSV file" htmlFor="csv-file">
        <input id="csv-file" type="file" accept=".csv,text/csv" className={`${controlClass} file:mr-3 file:rounded-sm file:border-0 file:bg-ink/8 file:px-3 file:py-1 file:font-medium`} onChange={(event) => void choose(event.target.files?.[0])} />
      </Field>
      {action.pending ? <p role="status" className="text-muted">Checking every row…</p> : null}
      {action.error ? <Notice tone="bad" role="alert">{action.error}</Notice> : null}
      {ready ? <Notice tone="good" role="status">All {result.totalRows} rows are ready to import.</Notice> : null}
      {result && result.errors.length > 0 ? (
        <div className="grid gap-3">
          <Notice tone="bad" role="alert">
            {result.errors.length} {result.errors.length === 1 ? "problem" : "problems"} in {result.totalRows} rows. Nothing was imported. Fix the file and choose it again.
          </Notice>
          <TableFrame label="Rows to fix">
            <thead><tr><th>Line</th><th>Column</th><th>Problem</th></tr></thead>
            <tbody>
              {result.errors.slice(0, 50).map((error, index) => (
                <tr key={index}><td>{error.line}</td><td>{error.field}</td><td className="whitespace-normal">{error.message}</td></tr>
              ))}
            </tbody>
          </TableFrame>
          {result.errorReportCsv ? <div><Button tone="secondary" onClick={() => downloadReport(result.errorReportCsv ?? "")}>Download rows to fix</Button></div> : null}
        </div>
      ) : null}
      <div className="flex justify-end">
        <Button disabled={!ready} pending={action.pending} onClick={() => { if (file) send(file.text, false); }}>
          {ready ? `Import ${result.totalRows} ${result.totalRows === 1 ? "record" : "records"}` : "Import"}
        </Button>
      </div>
    </div>
  );
}
