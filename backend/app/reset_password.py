"""Redefine a senha do usuário pelo terminal do servidor (caso você esqueça).

Uso:  docker compose exec backend python -m app.reset_password [usuario]
"""
import getpass
import sys

from app.database import SessionLocal, init_db
from app.models import User
from app.services.auth import delete_user_sessions, hash_password


def main() -> None:
    init_db()
    db = SessionLocal()
    try:
        users = db.query(User).order_by(User.id).all()
        if not users:
            print("Nenhum usuário cadastrado. Abra o app no navegador para criar o primeiro.")
            return
        user = users[0]
        if len(sys.argv) > 1:
            user = next((u for u in users if u.username == sys.argv[1].strip().lower()), None)
            if user is None:
                print("Usuário não encontrado. Existem:", ", ".join(u.username for u in users))
                return
        elif len(users) > 1:
            print("Há mais de uma conta. Informe o usuário:", ", ".join(u.username for u in users))
            return
        print(f"Redefinindo a senha de: {user.username}")
        new = getpass.getpass("Nova senha (mín. 8 caracteres): ")
        if len(new) < 8 or new != getpass.getpass("Repita a nova senha: "):
            print("Senhas diferentes ou muito curtas. Nada foi alterado.")
            return
        user.password_hash = hash_password(new)
        db.commit()
        delete_user_sessions(db, user.id)
        print("Senha alterada. Todas as sessões foram encerradas.")
    finally:
        db.close()


if __name__ == "__main__":
    main()
