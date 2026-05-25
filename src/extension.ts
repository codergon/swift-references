import * as vscode from 'vscode';

const DECLARATION_PATTERN = String.raw`^\s*(?:public\s+|private\s+|fileprivate\s+|internal\s+|open\s+|static\s+|final\s+|indirect\s+|mutating\s+|nonmutating\s+|override\s+|class\s+)*`;
const DECLARATION_KEYWORDS = ['struct', 'class', 'enum', 'protocol', 'actor', 'func', 'let', 'var', 'typealias'];

export function activate(context: vscode.ExtensionContext) {
  const provider = vscode.languages.registerDefinitionProvider(
    { language: 'swift', scheme: 'file' },
    {
      async provideDefinition(document, position, token) {
        const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_][A-Za-z0-9_]*/);

        if (!wordRange) {
          return undefined;
        }

        const symbol = document.getText(wordRange);
        const currentLine = document.lineAt(position.line).text;

        if (isDeclarationLine(currentLine, symbol)) {
          return undefined;
        }

        return findDeclaration(symbol, document.uri, token);
      }
    }
  );

  context.subscriptions.push(provider);
}

export function deactivate() {}

async function findDeclaration(symbol: string, currentUri: vscode.Uri, token: vscode.CancellationToken): Promise<vscode.Location | undefined> {
  const files = await vscode.workspace.findFiles('**/*.swift', '**/{.build,DerivedData,Pods,Carthage}/**');
  const orderedFiles = files.sort((left, right) => {
    if (left.toString() === currentUri.toString()) {
      return -1;
    }

    if (right.toString() === currentUri.toString()) {
      return 1;
    }

    return left.fsPath.localeCompare(right.fsPath);
  });

  for (const file of orderedFiles) {
    if (token.isCancellationRequested) {
      return undefined;
    }

    const document = await vscode.workspace.openTextDocument(file);
    const location = findDeclarationInDocument(document, symbol);

    if (location) {
      return location;
    }
  }

  return undefined;
}

function findDeclarationInDocument(document: vscode.TextDocument, symbol: string): vscode.Location | undefined {
  const declarationRegex = new RegExp(`${DECLARATION_PATTERN}(?:${DECLARATION_KEYWORDS.join('|')})\\s+${escapeRegex(symbol)}\\b`);

  for (let lineIndex = 0; lineIndex < document.lineCount; lineIndex += 1) {
    const line = document.lineAt(lineIndex).text;
    const match = declarationRegex.exec(line);

    if (!match) {
      continue;
    }

    const symbolStart = line.indexOf(symbol, match.index);
    const range = new vscode.Range(lineIndex, symbolStart, lineIndex, symbolStart + symbol.length);

    return new vscode.Location(document.uri, range);
  }

  return undefined;
}

function isDeclarationLine(line: string, symbol: string): boolean {
  const declarationRegex = new RegExp(`${DECLARATION_PATTERN}(?:${DECLARATION_KEYWORDS.join('|')})\\s+${escapeRegex(symbol)}\\b`);
  return declarationRegex.test(line);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
