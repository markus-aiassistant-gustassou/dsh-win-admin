# dsh-win-admin

Ferramenta `win-admin` do DSH e rota de consulta de aprovação usada pelo vigia
administrativo do Windows.

## O que faz

- `win-admin`: pede aprovação no chat, grava o script em
  `/root/Ambiente/entregas/comandos-admin/<id>.ps1` e espera o resultado.
- `GET /api/win-admin/approval?sessionId=...`: devolve os eventos
  `approval/asked` e `approval/decided` da sessão para o vigia conferir.

## Fluxo

1. O agente chama `win-admin` com um resumo e um script.
2. O DSH mostra o pedido de aprovação no chat.
3. Se você aprovar, a ferramenta grava o comando e espera o resultado.
4. O vigia administrativo confere a aprovação pela rota e só então executa.
5. Se você rejeitar, o comando não é gravado.

## Instalação

O pacote é um bundle local. A instalação é feita no perfil `web` e exige
reiniciar o DSH.
