# Gitea Actions

Dieser Ordner ist absichtlich ohne Workflows. Solange es ihn gibt, liest Gitea die
Workflows nur von hier und nicht aus `.github/workflows/`. Der GitHub-Pages-Workflow
soll nur auf GitHub (Haupt-Repo) laufen, nicht im Gitea-Spiegel; dort gibt es keinen
Runner dafür, die Läufe würden sonst endlos warten.
