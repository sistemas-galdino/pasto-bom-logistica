-- Desfaz a 0028_otif.sql.
drop table if exists motivos_reagendamento;
alter table entregas drop column if exists cliente_pediu_data;
alter table entregas drop column if exists data_entrega_real;
alter table entregas drop column if exists data_prometida;
