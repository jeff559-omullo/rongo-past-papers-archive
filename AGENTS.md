# Project Architecture

- Use Lovable Cloud for the app's database, authentication, file storage, and server-side functions through generated integrations, keeping preview and published data on one backend.
- Keep payment charges fixed in a server-side rule module instead of trusting browser-sent amounts, because browser requests can be changed by callers.