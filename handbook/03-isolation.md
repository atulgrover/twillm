# Isolation Strategy

When importing multiple documents we keep their content separate by using a *case* name that maps to a folder under `/Documents/`. The workflow is:

1. The client supplies a `case` value (e.g., `Case_Alpha`).
2. The server creates a sub‑directory `/Documents/<case>/` and stores the markdown file there.
3. The tiddler title is prefixed with the case (`Case_Alpha/DocumentName`). This ensures unique titles even if different cases contain files with the same base name.
4. In the wiki UI the titles appear under a hierarchical view, making it easy to browse per case.

Because the dynamic store watches the entire `/Documents/Case_Alpha/` tree, all subfolders are automatically loaded without additional configuration.
