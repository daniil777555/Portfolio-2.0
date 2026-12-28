# Portfolio projects

A collection of projects from the start of my journey learning software development till the nowdays.

## MySQL

[`MySQL/`](./MySQL/) contains exercises from when I was learning database
fundamentals: creating tables and relationships, querying and joining data, and
experimenting with views, stored procedures, functions, and triggers.

## Site constructor

[`site-constructor/`](./site-constructor/) is an early web-engineering project:
a small visual page builder where you can add, style, update, and remove page
blocks, then export the result as HTML.

## Python and machine learning

[`python/`](./python/) holds my Python learning exercises, covering programming
fundamentals as well as concurrency and machine learning. Many models may not show
very good results, as I trained them myself locally. Sometimes I had to gather data,
preprocess, annotate, and clean it before training models.

- [`python/ml/`](./python/ml/) is a collection of experiments with datasets,
  traditional machine-learning methods, neural networks, and reinforcement
  learning.
- [`python/ml/myModels/`](./python/ml/myModels/) contains simple implementations
  of algorithms such as KNN, linear and logistic regression, Naive Bayes,
  k-means, PCA, perceptrons, and SVMs, written to understand how they work.
- [`python/ml/Tenserflow/`](./python/ml/Tenserflow/) contains TensorFlow
  projects, including image classification, face detection, iris tracking,
  audio classification, toxic-comment classification, and lip-reading.
  Reinforcement-learning experiments include agents trained to play games.
- [`nn-in-web/`](./nn-in-web/) runs an image-classification model directly in
  the browser with TensorFlow.js. Images are processed client-side, without a
  server running the model.

## Spy Game

[`spy-game/`](./spy-game/) is an online version of a
social-deduction table game. Create a room and invite friends; players answer
the same question while the spy has a hidden role, then everyone votes on who
they think the spy is.

## CVai

[`cvai/`](./cvai/) is a local-first AI assistant for writing and editing CVs.
Users sign in with Google, add reference files and instructions, and work on
their resume in conversations with Gemini. TypeSafe Jev checks that requests
are relevant to CV writing. Conversation history is stored in PostgreSQL;
replies can be downloaded as Markdown or exported to Google Docs.

Planned improvements include PDF export and AI-assisted editing of saved
instructions and experience. Google Docs export is already available
but needs further refinement.

## SupremAI

[`dev-ai-skill/`](./dev-ai-skill/) contains SupremAI, a portable AI-assisted
development workflow for GitHub Copilot, Claude Code, and Codex. It coordinates
development and testing work with specialized agents, safety hooks, Figma MCP,
and project-scoped Serena memory and indexing. See its
[README](./dev-ai-skill/README.md) for installation and usage.
