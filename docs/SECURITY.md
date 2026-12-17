# Security Policy

## Supported Versions

We release patches for security vulnerabilities. Currently supported versions:

| Version | Supported          |
| ------- | ------------------ |
| 2.x     | :white_check_mark: |
| < 2.0   | :x:                |

## Reporting a Vulnerability

We take the security of Local LLM UI seriously. If you believe you have found a security vulnerability, please report it to us as described below.

### Please Do Not

- **Do not** open a public GitHub issue for security vulnerabilities
- **Do not** disclose the vulnerability publicly until it has been addressed

### How to Report

Report the vulnerability privately with GitHub: open the **Security** tab of the [repository](https://github.com/praveenc/local-llm-ui), then select **Report a vulnerability**. Include:

1. **Description** of the vulnerability
2. **Steps to reproduce** the issue
3. **Potential impact** of the vulnerability
4. **Suggested fix** (if you have one)

### What to Expect

- **Acknowledgment**: We will acknowledge receipt of your vulnerability report within 48 hours
- **Updates**: We will send you regular updates about our progress
- **Timeline**: We aim to address critical vulnerabilities within 7 days
- **Credit**: We will credit you in the security advisory (unless you prefer to remain anonymous)

## Security Best Practices

### For Users

1. **Keep Updated**: Always use the latest version of Local LLM UI
2. **Local Only**: This application is designed for local use only
3. **Network Security**: Do not expose Ollama or LM Studio ports to the internet
4. **Review Code**: Review the source code before running if you have concerns
5. **Dependencies**: Keep Node.js and npm updated

### For Developers

1. **Dependencies**: Regularly update dependencies to patch known vulnerabilities
2. **Code Review**: All code changes should be reviewed before merging
3. **Input Validation**: Validate and sanitize all user inputs
4. **Secrets**: Never commit API keys, tokens, or credentials
5. **HTTPS**: Use HTTPS for every connection to a cloud provider or a remote MCP server

## Known Security Considerations

### Local-First Architecture

- **Local server**: The app runs a server on your computer (`npm run dev` or `npm start`). The server listens only on the loopback addresses of your computer.
- **Same-origin guard**: Every `/api` route refuses a request from another site (SEC-13). The standalone server also refuses a request with another `Host` header (SEC-27).
- **Your rights**: The server runs with the rights of your user account. It starts MCP servers and `kiro-cli` as programs on your computer.

### Network Connections

- **Ollama**: Connects to `localhost:11434`
- **LM Studio**: Connects to `localhost:1234`
- **Splash**: Connects to `127.0.0.1:8000`, or to the port in `SPLASH_PORT`
- **Kiro CLI**: When `kiro-cli` is installed, the server runs `kiro-cli --version` and `kiro-cli whoami -f json` to show its state in Preferences. It runs the program directly, with no shell and fixed arguments. The account email goes only to the app's own pages and is not logged
- **Cloud providers**: When you turn on Amazon Bedrock, Bedrock Mantle, Anthropic, OpenRouter, Groq, or Cerebras, the server sends your messages and attachments to that provider.
- **Web search**: When you turn on web search, the server sends the search query to Brave Search, Exa, or Tavily.
- **MCP servers**: A remote MCP server gets the tool calls of the model. A local MCP server runs as a program on your computer.

### Data Storage

- **Chats**: The server keeps chats, messages, attachments, and saved prompts in a SQLite database in `~/.local-llm-ui/data/`. The folder has mode 0700 and the files have mode 0600.
- **Settings**: The server keeps the provider choice and the Kiro settings in `~/.local-llm-ui/`.
- **API keys and preferences**: The browser keeps them in `localStorage` for the address of the app. The app does not write a key to a file or a log.
- **Delete data**: Clearing the browser data removes the keys and preferences, but not the chats. To remove the chats, delete them in the app or delete `~/.local-llm-ui/data/`.

## Security Features

### Current

- ✅ Server listens only on the loopback addresses
- ✅ Same-origin guard on every `/api` route, and body size limits
- ✅ API keys go to the server only in the request that needs them, and never to a log
- ✅ Content Security Policy (CSP) header with `frame-ancestors`, `object-src`, `base-uri`, and `img-src` (`server/static.ts`)
- ✅ `X-Frame-Options`, `X-Content-Type-Options`, and `Referrer-Policy` headers
- ✅ Open source code for transparency

See [SECURITY-LEARNINGS.md](SECURITY-LEARNINGS.md) for each rule (SEC-01 and up).

### Planned

- 🔄 CSP `script-src` and `style-src` (the dev server and the pre-paint script in `index.html` need inline code)
- 🔄 Regular security audits
- 🔄 Automated dependency vulnerability scanning

## Vulnerability Disclosure Policy

### Our Commitment

- We will respond to security reports within 48 hours
- We will work with you to understand and address the issue
- We will keep you informed of our progress
- We will credit you in the security advisory (if desired)

### Disclosure Timeline

1. **Day 0**: Vulnerability reported
2. **Day 1-2**: Acknowledgment sent
3. **Day 3-7**: Investigation and fix development
4. **Day 7-14**: Testing and verification
5. **Day 14+**: Public disclosure and release

### Public Disclosure

- We will coordinate disclosure timing with the reporter
- We will publish a security advisory on GitHub
- We will release a patched version
- We will update the CHANGELOG

## Security Updates

Security updates will be released as:

- **Patch versions** (2.x.y) for minor security fixes
- **Minor versions** (2.x.0) for moderate security issues
- **Major versions** (x.0.0) for critical security changes

## Dependencies

We regularly monitor and update dependencies for security vulnerabilities:

- **npm audit**: Run regularly to check for known vulnerabilities
- **Manual review**: Critical dependencies reviewed manually

## Scope

### In Scope

- Security vulnerabilities in the application code
- Dependency vulnerabilities
- Configuration issues leading to security problems
- XSS, CSRF, or injection vulnerabilities
- Authentication/authorization bypasses (if applicable)

### Out of Scope

- Issues in a model provider, an MCP server, or Kiro CLI (report them to that project)
- Browser vulnerabilities
- Operating system vulnerabilities
- Social engineering attacks
- Physical access attacks

## Contact

For security concerns, please contact the project maintainers:

- **GitHub**: Report a vulnerability in the **Security** tab of the [repository](https://github.com/praveenc/local-llm-ui)

## Additional Resources

- [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- [Node.js Security Best Practices](https://nodejs.org/en/docs/guides/security/)
- [React Security Best Practices](https://react.dev/learn/security)

## Acknowledgments

We thank the security researchers and contributors who help keep Local LLM UI secure.

---

**Last Updated**: December 16, 2026
