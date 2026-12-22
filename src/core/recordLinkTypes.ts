// Data exchanged with the webview. Keep these types independent of the Node record readers.
export type LinkField = 'references' | 'documentation' | 'decisions' | 'modifiedFiles';

export interface LinkTarget {
  identity: string;
  id?: string;
  title?: string;
  status?: string;
  archived?: boolean;
  supersededBy?: string;
}

export interface TaskLinks {
  writable: boolean;
  groups: Array<{
    field: LinkField;
    label: string;
    items: Array<{ value: string; target?: LinkTarget; successor?: LinkTarget }>;
  }>;
  choices: Array<{ value: string; title: string; status?: string; file: string }>;
}

export type Relation = 'origin' | 'explicit' | 'mention' | 'predecessor' | 'successor' | 'current';
export interface RelatedRecord {
  relation: Relation;
  kind: 'doc' | 'decision' | 'task';
  project: string;
  file: string;
  id: string;
  label: string;
  title: string;
  questionIndex?: number;
  line?: number;
  revision?: string;
  archived?: boolean;
}
