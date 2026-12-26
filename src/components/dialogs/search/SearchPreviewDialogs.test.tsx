import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  emitSearchEvents,
  mockCancelSearch,
  mockSearchFiles,
  registerSearchPreviewDialogsTestLifecycle,
} from './SearchPreviewDialogs.test-harness';
import { SearchPreviewDialogs } from './SearchPreviewDialogs';
import type { SearchEvent } from './SearchPreviewDialogs.test-harness';

describe('SearchPreviewDialogs', () => {
  registerSearchPreviewDialogsTestLifecycle();

  it("passes advanced search options to searchFiles", async () => {
    render(<SearchPreviewDialogs />);

    fireEvent.change(screen.getByPlaceholderText("Find files..."), {
      target: { value: "report" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));

    fireEvent.click(screen.getByLabelText("Case sensitive"));
    fireEvent.click(screen.getByLabelText("Include hidden files"));
    fireEvent.change(screen.getByLabelText("Entry kind"), {
      target: { value: "files" },
    });
    fireEvent.change(screen.getByLabelText("Scope"), {
      target: { value: "path" },
    });
    fireEvent.change(screen.getByLabelText("Extensions"), {
      target: { value: ".md, txt" },
    });
    fireEvent.change(screen.getByLabelText("Min size (bytes)"), {
      target: { value: "100" },
    });
    fireEvent.change(screen.getByLabelText("Max size (bytes)"), {
      target: { value: "4096" },
    });
    fireEvent.change(screen.getByLabelText("Modified after"), {
      target: { value: "2026-04-01" },
    });
    fireEvent.change(screen.getByLabelText("Modified before"), {
      target: { value: "2026-04-22" },
    });
    fireEvent.change(screen.getByLabelText("Max results"), {
      target: { value: "250" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => {
      expect(mockSearchFiles).toHaveBeenCalledTimes(1);
    });

    const [, options] = mockSearchFiles.mock.calls[0];
    expect(options).toMatchObject({
      query: "report",
      useRegex: false,
      caseSensitive: false,
      includeHidden: false,
      scope: "path",
      entryKind: "files",
      extensions: ["md", "txt"],
      minSizeBytes: 100,
      maxSizeBytes: 4096,
      maxResults: 250,
    });
    expect((options as { modifiedAfterMs: number | null }).modifiedAfterMs).not.toBeNull();
    expect((options as { modifiedBeforeMs: number | null }).modifiedBeforeMs).not.toBeNull();
  });

  it("renders results returned from the search event stream", async () => {
    mockSearchFiles.mockImplementation(
      async (
        _startPath: string,
        _options: unknown,
        onEvent: (event: SearchEvent) => void
      ) => {
        emitSearchEvents(onEvent, [
          { name: "notes.txt", path: "/home/user/notes.txt", size: 1024, is_dir: false },
        ]);
      }
    );

    render(<SearchPreviewDialogs />);

    fireEvent.change(screen.getByPlaceholderText("Find files..."), {
      target: { value: "notes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => {
      expect(screen.getByText("/home/user/notes.txt")).toBeInTheDocument();
    });
  });

  it("shows the matching line and skipped files for a content search", async () => {
    mockSearchFiles.mockImplementation(
      async (
        _startPath: string,
        _options: unknown,
        onEvent: (event: SearchEvent) => void
      ) => {
        onEvent({
          type: "ResultBatch",
          payload: [
            {
              name: "a.py",
              path: "/home/user/a.py",
              is_dir: false,
              line_number: 3,
              line_text: "import seaborn",
            },
          ],
        });
        onEvent({
          type: "Finished",
          payload: {
            total_matches: 1,
            skipped: { binary: 2, too_large: 1, unreadable: 0, cloud: 0, dependency_dirs: 3 },
          },
        });
      }
    );
    render(<SearchPreviewDialogs />);

    fireEvent.change(screen.getByLabelText("Scope"), { target: { value: "content" } });
    fireEvent.change(screen.getByPlaceholderText("Find text in files..."), {
      target: { value: "seaborn" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.getByLabelText("Entry kind")).toBeDisabled();
    const skipDependencies = screen.getByLabelText("Skip node_modules and target folders");
    expect(skipDependencies).toBeChecked();
    expect(skipDependencies).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    expect(await screen.findByText("3: import seaborn")).toBeInTheDocument();
    expect(
      screen.getByText("Not searched: 1 over 5 MB, 2 not plain text, 3 node_modules/target folder(s)"),
    ).toBeInTheDocument();
    expect(mockSearchFiles.mock.calls[0][1]).toMatchObject({
      scope: "content",
      excludeDependencyDirs: null,
    });

    fireEvent.click(skipDependencies);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(mockSearchFiles).toHaveBeenCalledTimes(2));
    expect(mockSearchFiles.mock.calls[1][1]).toMatchObject({ excludeDependencyDirs: false });
    await waitFor(() => expect(screen.getByRole("button", { name: "Search" })).toBeEnabled());

    // 직접 고른 값은 범위를 바꿔도 유지한다.
    fireEvent.change(screen.getByLabelText("Scope"), { target: { value: "name" } });
    expect(skipDependencies).toBeEnabled();
    expect(skipDependencies).not.toBeChecked();
    fireEvent.click(skipDependencies);
    expect(skipDependencies).toBeChecked();
  });

  it("keeps found results after cancelling and stops the backend search", async () => {
    mockSearchFiles.mockImplementation(
      async (
        _startPath: string,
        _options: unknown,
        onEvent: (event: SearchEvent) => void
      ) => {
        onEvent({
          type: "ResultBatch",
          payload: [{ name: "a.txt", path: "/home/user/a.txt", is_dir: false }],
        });
      }
    );
    render(<SearchPreviewDialogs />);

    fireEvent.change(screen.getByPlaceholderText("Find files..."), { target: { value: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(mockCancelSearch).toHaveBeenCalledExactlyOnceWith(mockSearchFiles.mock.calls[0][4]);
    expect(screen.getByText("/home/user/a.txt")).toBeInTheDocument();
    expect(screen.getByText("Search cancelled. Results may be incomplete.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search" })).toBeEnabled();
  });

  it("stops the backend search when the dialog closes", async () => {
    mockSearchFiles.mockResolvedValue(undefined);
    render(<SearchPreviewDialogs />);

    fireEvent.change(screen.getByPlaceholderText("Find files..."), { target: { value: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByRole("button", { name: "Cancel" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(mockCancelSearch).toHaveBeenCalledExactlyOnceWith(mockSearchFiles.mock.calls[0][4]);
    });
  });
});
