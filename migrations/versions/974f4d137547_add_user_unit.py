from alembic import op
import sqlalchemy as sa

revision = '974f4d137547'
down_revision = '95a50c0372eb'
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.add_column(sa.Column('unit', sa.String(length=2), server_default='lb', nullable=False))


def downgrade():
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.drop_column('unit')
