/** The Problems filter's table (`problemsModel.ts`): one row for each extension, with its reason and what to do. */
import React, { useMemo, useState } from 'react';
import { Ban, CheckCircle2, Download, MoreHorizontal, PowerOff, RotateCcw, SkipForward, Trash2 } from 'lucide-react';
import { Button, Chip, DataTable, Menu, type DataColumn, type DataTableProps, type MenuItem } from '../ui';
import { repositoryColumn } from './extensionFacets';
import { extensionFacts, type ExtensionLine } from './drilldownModel';
import { useTableActions, type ExtensionTableActions } from './InstalledTables';
import { extensionTarget } from './inspectorModel';
import { describeProblem, planProblems, PROBLEM_KINDS, problemsOf, type ProblemKind } from './problemsModel';
import { describeWhen } from './updateButtonModel';

function tryAgain(lines: readonly ExtensionLine[], actions: ExtensionTableActions): void {
  const plan = planProblems(lines);
  // Pressed for one: its own file first. For many: the best copy of each, wherever it is listed.
  plan.install.forEach((plugins, url) => actions.install(plugins, url, plan.installCount > 1));
  plan.update.forEach(actions.update);
}

function exclude(lines: readonly ExtensionLine[], actions: ExtensionTableActions): void {
  const plan = planProblems(lines);
  if (plan.exclude.length > 0) actions.setLeftOut(plan.exclude, true);
  if (plan.turnOff.length > 0) actions.setExtensionsEnabled(plan.turnOff, false);
}

const RowActions: React.FC<{ line: ExtensionLine; onSkipUpdate: (internalName: string) => void }> = ({ line, onSkipUpdate }) => {
  const actions = useTableActions();
  const { internalName, name } = extensionFacts(line);
  const kind = line.problem!.kind;
  const job = actions.jobFor(`ext:${internalName}`);
  if (job?.state === 'queued') return <span className="dt__muted" role="status">Waiting</span>;
  if (job?.state === 'running') {
    return <span className="dt__muted" role="status">{job.kind === 'update' ? 'Updating' : 'Installing'}{job.percent ? ` ${Math.round(job.percent)}%` : '…'}</span>;
  }
  const items: MenuItem[] = [
    ...(kind === 'update' ? [{ label: 'Skip this version', icon: SkipForward, description: 'The next one is offered again', onSelect: () => onSkipUpdate(internalName) }] : []),
    line.entry
      ? { label: 'Turn off', icon: PowerOff, description: 'Goes to Excluded', onSelect: () => actions.setExtensionsEnabled([internalName], false) }
      : { label: 'Exclude', icon: Ban, description: 'Goes to Excluded; installs leave it out', onSelect: () => actions.setLeftOut([internalName], true) },
    ...(line.entry ? [{ label: 'Uninstall', icon: Trash2, tone: 'danger' as const, separatorBefore: true, onSelect: () => actions.uninstall([internalName]) }] : []),
  ];
  return (
    <span className="ext-status">
      {kind === 'broken' ? (
        <Button size="compact" icon={PowerOff} aria-label={`Turn off ${name}`} onClick={() => actions.setExtensionsEnabled([internalName], false)}>Turn off</Button>
      ) : (
        <Button
          size="compact"
          icon={kind === 'marked' ? Download : RotateCcw}
          aria-label={kind === 'marked' ? `Install ${name} anyway` : `Try ${name} again`}
          onClick={() => tryAgain([line], actions)}
        >
          {kind === 'marked' ? 'Install anyway' : 'Try again'}
        </Button>
      )}
      <Menu
        label={`More for ${name}`}
        items={items}
        trigger={(props) => <Button {...props} size="compact" variant="ambient" iconOnly icon={MoreHorizontal} aria-label={`More for ${name}`} />}
      />
    </span>
  );
};

export const ProblemsTable: React.FC<{
  /** Every line under Problems, whatever is searched. */
  lines: readonly ExtensionLine[];
  /** What the search leaves of them. */
  found: readonly ExtensionLine[];
  search: DataTableProps<ExtensionLine>['search'];
  onSkipUpdate: (internalName: string) => void;
}> = ({ lines, found, search, onSkipUpdate }) => {
  const actions = useTableActions();
  const [chosen, setChosen] = useState<ProblemKind | null>(null);
  const kinds = PROBLEM_KINDS.filter((kind) => problemsOf(lines, kind.id).length > 0);
  const kind = kinds.find((entry) => entry.id === chosen) ?? kinds[0];

  const columns = useMemo<DataColumn<ExtensionLine>[]>(
    () => [
      {
        id: 'name',
        label: 'Extension',
        locked: true,
        value: (l) => extensionFacts(l).name,
        render: (l) => {
          const { name, version } = extensionFacts(l);
          return <>{name}{version ? <span className="dt__ver">v{version}</span> : null}</>;
        },
      },
      {
        id: 'why',
        label: 'Why',
        filter: 'select',
        value: (l) => describeProblem(l.problem!),
        render: (l) => <span className="ext-problem__why" title={l.problem!.message}>{describeProblem(l.problem!)}</span>,
      },
      { ...repositoryColumn<ExtensionLine>((l) => l.row.name), hideBelow: 960 },
      ...(kind?.id === 'install' || kind?.id === 'update'
        ? [{
            id: 'when',
            label: 'Tried',
            filter: false as const,
            first: 'desc' as const,
            hideBelow: 960,
            value: (l: ExtensionLine) => l.problem!.at ?? null,
            render: (l: ExtensionLine) => (
              <span className="dt__muted" title={l.problem!.at ? new Date(l.problem!.at).toLocaleString() : undefined}>
                {l.problem!.at ? describeWhen(l.problem!.at) : '—'}{(l.problem!.count ?? 0) > 1 ? `, ${l.problem!.count} times` : ''}
              </span>
            ),
          }]
        : []),
      {
        id: 'actions',
        label: '',
        sortable: false,
        filter: false,
        locked: true,
        align: 'right',
        value: () => null,
        render: (l) => <RowActions line={l} onSkipUpdate={onSkipUpdate} />,
      },
    ],
    [kind?.id, onSkipUpdate]
  );

  if (!kind) {
    return (
      <div className="ext-excluded__empty">
        <CheckCircle2 size={20} aria-hidden />
        <strong>No problems</strong>
        <p>What cannot be installed or updated is listed here with the reason, and does not count as Not installed or Updates.</p>
      </div>
    );
  }

  const rows = problemsOf(found, kind.id);
  const again = kind.id === 'install' || kind.id === 'update';
  return (
    <div className="ext-problems">
      <div className="ext-excluded__summary">
        {kinds.map((entry) => (
          <Chip key={entry.id} size="compact" selected={entry.id === kind.id} count={problemsOf(found, entry.id).length} onClick={() => setChosen(entry.id)}>
            {entry.label}
          </Chip>
        ))}
        <span>{kind.note}</span>
      </div>
      <DataTable
        key={kind.id}
        flow="page"
        name={`extension-problems-${kind.id}`}
        noun="extensions"
        rows={rows}
        total={problemsOf(lines, kind.id).length}
        rowKey={(l) => l.key}
        columns={columns}
        selectable
        search={search}
        defaultSort={{ by: 'name', order: 'asc' }}
        rowDisabled={(l) => {
          const state = actions.jobFor(`ext:${extensionFacts(l).internalName}`)?.state;
          return state === 'queued' || state === 'running';
        }}
        onRowClick={(l) => actions.inspect(extensionTarget(l.row.key, extensionFacts(l).internalName))}
        toolbar={(shown) =>
          again && shown.length > 1 ? (
            <Button size="compact" icon={RotateCcw} onClick={() => tryAgain(shown, actions)}>Try all {shown.length} again</Button>
          ) : null
        }
        bulkActions={(picked, clear) => {
          const act = (action: (lines: readonly ExtensionLine[], actions: ExtensionTableActions) => void) => () => {
            action(picked, actions);
            clear();
          };
          return (
            <>
              {kind.id !== 'broken' ? (
                <Button size="compact" variant="prominent" icon={again ? RotateCcw : Download} onClick={act(tryAgain)}>
                  {again ? `Try ${picked.length} again` : `Install ${picked.length} anyway`}
                </Button>
              ) : null}
              <Button size="compact" icon={planProblems(picked).turnOff.length > 0 ? PowerOff : Ban} title="They go to Excluded, and nothing asks about them again" onClick={act(exclude)}>
                {planProblems(picked).turnOff.length > 0 ? 'Turn off' : 'Exclude'} {picked.length}
              </Button>
              {kind.id === 'broken' ? (
                <Button size="compact" variant="destructive" icon={Trash2} onClick={() => { actions.uninstall(picked.map((l) => extensionFacts(l).internalName)); clear(); }}>
                  Uninstall {picked.length}
                </Button>
              ) : null}
            </>
          );
        }}
      />
    </div>
  );
};
