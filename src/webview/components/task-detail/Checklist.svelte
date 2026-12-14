<script lang="ts">
  import type { ChecklistItem } from '../../lib/types';

  interface Props {
    title: string;
    items: ChecklistItem[];
    listType: 'acceptanceCriteria' | 'definitionOfDone';
    taskId: string;
    /** The item as shown, so the extension can refuse a toggle when the list changed */
    onToggle: (listType: string, itemId: number, itemText: string, itemChecked: boolean) => void;
    onUpdateText?: (text: string) => void;
    isReadOnly?: boolean;
  }

  let {
    title,
    items,
    listType,
    taskId,
    onToggle,
    onUpdateText,
    isReadOnly = false,
  }: Props = $props();

  function autofocusAction(node: HTMLElement) {
    node.focus();
  }

  // The item being edited, as it was when editing began. Items are numbered by position, so a
  // refresh (the file changed on disk) can move it
  let editing: {
    taskId: string;
    id: number;
    original: string;
    checked: boolean;
    unique: boolean;
  } | null = $state(null);
  let editingText = $state('');
  // The edited item now, in the task where editing began: still at its position as it was,
  // else the one item with its text when only it had that text. None when it is gone or
  // renamed, or when its text named several items: the edit is dropped rather than saved over
  // another item. (Moving the editor to another row blurs it, which saves the edit to the item.)
  const editingItemId = $derived.by(() => {
    if (!editing || editing.taskId !== taskId) return null;
    const { id, original, checked, unique } = editing;
    const atPosition = items.find((item) => item.id === id);
    if (atPosition?.text === original && atPosition.checked === checked) return id;
    if (!unique) return null;
    const matches = items.filter((item) => item.text === original);
    return matches.length === 1 ? matches[0].id : null;
  });
  // The last rename saved, until the view refreshes: a toggle of that item names the text the
  // file now holds. A refresh brings a new items list, which ends it
  let savedRename: {
    shown: ChecklistItem[];
    id: number;
    from: string;
    to: string;
  } | null = null;
  let newItemText = $state('');
  let prevTaskId = '';

  // Reset state when switching tasks
  $effect(() => {
    if (taskId !== prevTaskId) {
      prevTaskId = taskId;
      editing = null;
      newItemText = '';
    }
  });

  const checkedCount = $derived(items.filter((i) => i.checked).length);
  const totalCount = $derived(items.length);
  const progress = $derived(totalCount > 0 ? `${checkedCount} of ${totalCount} complete` : '');
  const isComplete = $derived(checkedCount === totalCount && totalCount > 0);

  function reconstructAndSave(modifiedItems: Array<{ id: number; text: string; checked: boolean }>) {
    if (!onUpdateText) return;
    const text = modifiedItems
      .map((item) => `- [${item.checked ? 'x' : ' '}] #${item.id} ${item.text}`)
      .join('\n');
    onUpdateText(text);
  }

  function startEditing(item: ChecklistItem) {
    if (isReadOnly || !onUpdateText) return;
    editing = {
      taskId,
      id: item.id,
      original: item.text,
      checked: item.checked,
      unique: items.filter((other) => other.text === item.text).length === 1,
    };
    editingText = item.text;
  }

  function saveEdit() {
    const id = editingItemId;
    const from = editing?.original;
    editing = null;
    if (id === null || from === undefined) return;
    if (editingText !== from) savedRename = { shown: items, id, from, to: editingText };
    reconstructAndSave(items.map((item) => (item.id === id ? { ...item, text: editingText } : item)));
  }

  /** The item's text as the file holds it: a rename just saved, else what is shown */
  function fileText(item: ChecklistItem): string {
    const rename = savedRename;
    return rename && rename.shown === items && rename.id === item.id && rename.from === item.text
      ? rename.to
      : item.text;
  }

  function toggle(item: ChecklistItem) {
    if (isReadOnly) return;
    if (editingItemId === item.id && editingText === editing?.original) {
      // The item being edited, unchanged: close the editor and toggle only its checkbox
      editing = null;
    } else if (editingItemId === item.id) {
      // The item being edited: save its text and new state in one write, so neither undoes
      // the other
      editing = null;
      reconstructAndSave(
        items.map((other) =>
          other.id === item.id ? { ...other, text: editingText, checked: !other.checked } : other
        )
      );
      return;
    }
    onToggle(listType, item.id, fileText(item), item.checked);
  }

  function cancelEdit() {
    editing = null;
  }

  function deleteItem(itemId: number) {
    const remaining = items.filter((item) => item.id !== itemId);
    const renumbered = remaining.map((item, i) => ({ ...item, id: i + 1 }));
    reconstructAndSave(renumbered);
  }

  function addItem() {
    if (!newItemText.trim()) return;
    const newId = items.length + 1;
    const newItems = [...items, { id: newId, text: newItemText.trim(), checked: false }];
    newItemText = '';
    reconstructAndSave(newItems);
  }

  function handleEditKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    }
  }

  function handleAddKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      addItem();
    }
  }
</script>

<div class="section">
  <div class="section-header">
    <div class="section-title">{title}</div>
    <div style="display: flex; align-items: center; gap: 8px;">
      {#if progress}
        <span
          class="progress-indicator"
          class:complete={isComplete}
          data-testid="{listType}-progress"
        >
          {progress}
        </span>
      {/if}
    </div>
  </div>
  {#if items.length > 0}
    <ul class="checklist">
      {#each items as item (item.id)}
        <li
          class="checklist-item"
          class:checked={item.checked}
          data-list-type={listType}
          data-item-id={item.id}
          data-testid="{listType}-item-{item.id}"
        >
          <button
            type="button"
            class="checklist-checkbox"
            onmousedown={(e) => {
              // Keep the edit open until the click, which saves it with the toggle
              if (editingItemId === item.id) e.preventDefault();
            }}
            onclick={() => toggle(item)}
            aria-pressed={item.checked}
            disabled={isReadOnly}
            data-testid="{listType}-toggle-{item.id}"
          >
            <span class="checkbox">{item.checked ? '☑' : '☐'}</span>
          </button>
          {#if editingItemId === item.id}
            <input
              class="checklist-item-input"
              type="text"
              bind:value={editingText}
              onblur={saveEdit}
              onkeydown={handleEditKeydown}
              data-testid="{listType}-item-input-{item.id}"
              use:autofocusAction
            />
          {:else}
            {#if onUpdateText && !isReadOnly}
              <span
                class="checklist-text editable"
                onclick={() => startEditing(item)}
                onkeydown={(e) => e.key === 'Enter' && startEditing(item)}
                role="button"
                tabindex={0}
              >
                {item.text}
              </span>
            {:else}
              <span class="checklist-text">
                {item.text}
              </span>
            {/if}
          {/if}
          {#if onUpdateText && !isReadOnly}
            <button
              type="button"
              class="checklist-delete-btn"
              onclick={() => deleteItem(item.id)}
              data-testid="{listType}-delete-{item.id}"
              title="Remove item"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <span class="empty-value">None defined</span>
  {/if}
  {#if onUpdateText && !isReadOnly}
    <div class="checklist-add" data-testid="{listType}-add">
      <input
        type="text"
        class="checklist-add-input"
        placeholder="Add item..."
        bind:value={newItemText}
        onkeydown={handleAddKeydown}
        data-testid="{listType}-add-input"
      />
      <button
        type="button"
        class="checklist-add-btn"
        onclick={addItem}
        disabled={!newItemText.trim()}
        data-testid="{listType}-add-btn"
      >
        Add
      </button>
    </div>
  {/if}
</div>
