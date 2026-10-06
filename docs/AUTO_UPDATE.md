# MoedaVerde Desktop Auto-Update

## Objetivo

A partir da linha desktop `0.3.x`, o usuário baixa o executável apenas na primeira instalação.

No primeiro uso o executável é copiado para:

`%LOCALAPPDATA%\MoedaVerde\App\MoedaVerde.exe`

O vínculo permanece fora do executável em `%APPDATA%\MoedaVerde\agent.json`, portanto uma atualização não exige novo pareamento.

## Fluxo no computador

1. O app registra/valida sua identidade local no `mv-extension-bridge`.
2. O app chama `update_manifest` no bridge.
3. O bridge devolve o release estável ativo de `mv_agent_releases`.
4. O app só aceita download HTTPS no bucket público `mv-agent-releases` deste projeto Supabase.
5. O executável é baixado para `%APPDATA%\MoedaVerde\Updates`.
6. O SHA-256 do arquivo precisa ser exatamente igual ao manifesto.
7. O update pode ser baixado enquanto o Agent roda, mas não pode ser aplicado enquanto:
   - existir operação DEMO aberta; ou
   - o Agent estiver ARMADO.
8. Ao aplicar, um helper PowerShell espera o processo atual sair, troca o EXE, inicia a nova versão e espera um marcador de saúde da GUI.
9. Se a nova GUI não confirmar inicialização, o helper restaura automaticamente o EXE anterior.

## Segurança

- Conta real continua fora do escopo de execução automática.
- O auto-update não altera `agent.json`, BrowserProfile, vínculo ou configurações.
- O pacote é validado por tamanho, origem permitida e SHA-256.
- O bucket de releases é público somente para leitura.
- Upload público não fica permanentemente habilitado.
- A proteção adicional ideal para distribuição comercial é Authenticode/code signing.

## Publicação de uma versão

1. Alterar `__version__`.
2. Criar temporariamente uma policy de INSERT em `storage.objects` para o caminho exato:
   `stable/MoedaVerde-X.Y.Z.exe`.
3. Fazer commit com prefixo `release:`.
4. A GitHub Action:
   - valida imports;
   - roda o self-test do updater;
   - compila com PyInstaller;
   - roda o self-test real da GUI;
   - roda o self-test do updater dentro do EXE compilado;
   - calcula SHA-256/tamanho;
   - publica o EXE no Storage;
   - publica o artifact privado do workflow.
5. Remover imediatamente a policy temporária de upload.
6. Inserir/atualizar a linha do release em `mv_agent_releases` com URL pública, SHA-256 e tamanho.
7. Confirmar que o objeto existe em `storage.objects` e que não restou policy temporária.

## Release estável atual

- Versão: `0.3.1`
- Plataforma: `windows-x64`
- Canal: `stable`
- SHA-256: `b672784abfb080f4bd759dbd177b5ee75d910a45ab9fb23a2893c0b7e1f93ff9`
- Tamanho: `48.950.605 bytes`

