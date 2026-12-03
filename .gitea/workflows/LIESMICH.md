# Gitea Actions

Dieser Ordner ist absichtlich ohne Workflows. Solange es ihn gibt, liest Gitea die
Workflows nur von hier und nicht aus `.github/workflows/`. Der GitHub-Pages-Workflow
dort soll nur im GitHub-Spiegel laufen; auf Gitea gibt es keinen Runner dafür, die
Läufe würden sonst endlos warten.
