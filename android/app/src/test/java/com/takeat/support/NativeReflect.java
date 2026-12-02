package com.takeat.support;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;

/**
 * Injeção/leitura de campos private e invocação de métodos private — os módulos
 * nativos não têm seams (setter/@VisibleForTesting), então o teste alcança
 * {@code clisitef}/{@code service}/{@code executor}/{@code inTransaction} etc. por
 * reflection (ver plano D4/D5). Centralizado aqui para o custo de fragilidade
 * (renome de campo) ficar num ponto só.
 *
 * <p>Percorre a hierarquia de classes (o campo pode estar numa superclasse) e faz
 * {@code setAccessible(true)}. {@link #invoke}/{@link #invokeStatic} desembrulham a
 * {@link InvocationTargetException} para o teste ver a exceção REAL lançada pelo
 * método sob teste (ex.: {@code getBuffer} lança → o módulo cai no catch).
 */
public final class NativeReflect {

  private NativeReflect() {}

  /* ----------------------------- campos ----------------------------- */

  public static void setField(Object target, String name, Object value) {
    Field f = findField(target.getClass(), name);
    try {
      f.set(target, value);
    } catch (IllegalAccessException e) {
      throw new RuntimeException("setField " + name, e);
    }
  }

  @SuppressWarnings("unchecked")
  public static <T> T getField(Object target, String name) {
    Field f = findField(target.getClass(), name);
    try {
      return (T) f.get(target);
    } catch (IllegalAccessException e) {
      throw new RuntimeException("getField " + name, e);
    }
  }

  public static void setStaticField(Class<?> cls, String name, Object value) {
    Field f = findField(cls, name);
    try {
      f.set(null, value);
    } catch (IllegalAccessException e) {
      throw new RuntimeException("setStaticField " + name, e);
    }
  }

  @SuppressWarnings("unchecked")
  public static <T> T getStaticField(Class<?> cls, String name) {
    Field f = findField(cls, name);
    try {
      return (T) f.get(null);
    } catch (IllegalAccessException e) {
      throw new RuntimeException("getStaticField " + name, e);
    }
  }

  private static Field findField(Class<?> cls, String name) {
    for (Class<?> c = cls; c != null; c = c.getSuperclass()) {
      try {
        Field f = c.getDeclaredField(name);
        f.setAccessible(true);
        return f;
      } catch (NoSuchFieldException ignored) {
        // sobe pra superclasse
      }
    }
    throw new RuntimeException("campo não encontrado: " + name + " em " + cls);
  }

  /* ---------------------------- métodos ----------------------------- */

  /**
   * Invoca um método de instância (private inclusive). {@code paramTypes} desambigua
   * sobrecargas — passe os tipos EXATOS declarados na assinatura.
   */
  public static Object invoke(
      Object target, String name, Class<?>[] paramTypes, Object... args) {
    Method m = findMethod(target.getClass(), name, paramTypes);
    try {
      return m.invoke(target, args);
    } catch (IllegalAccessException e) {
      throw new RuntimeException("invoke " + name, e);
    } catch (InvocationTargetException e) {
      throw rethrow(e.getCause());
    }
  }

  /** Invoca um método static (private inclusive) — ex.: {@code stateFromExtCode}. */
  public static Object invokeStatic(
      Class<?> cls, String name, Class<?>[] paramTypes, Object... args) {
    Method m = findMethod(cls, name, paramTypes);
    try {
      return m.invoke(null, args);
    } catch (IllegalAccessException e) {
      throw new RuntimeException("invokeStatic " + name, e);
    } catch (InvocationTargetException e) {
      throw rethrow(e.getCause());
    }
  }

  private static Method findMethod(
      Class<?> cls, String name, Class<?>[] paramTypes) {
    for (Class<?> c = cls; c != null; c = c.getSuperclass()) {
      try {
        Method m = c.getDeclaredMethod(name, paramTypes);
        m.setAccessible(true);
        return m;
      } catch (NoSuchMethodException ignored) {
        // sobe pra superclasse
      }
    }
    throw new RuntimeException("método não encontrado: " + name + " em " + cls);
  }

  /** Desembrulha a causa: RuntimeException/Error passam direto; checked viram unchecked. */
  private static RuntimeException rethrow(Throwable cause) {
    if (cause instanceof RuntimeException) {
      return (RuntimeException) cause;
    }
    if (cause instanceof Error) {
      throw (Error) cause;
    }
    return new RuntimeException(cause);
  }

  /** Conveniência para assinaturas sem argumentos. */
  public static final Class<?>[] NO_PARAMS = new Class<?>[0];

  /** true se o campo existe (útil para o teste falhar cedo com mensagem clara). */
  public static boolean hasField(Class<?> cls, String name) {
    for (Class<?> c = cls; c != null; c = c.getSuperclass()) {
      try {
        c.getDeclaredField(name);
        return true;
      } catch (NoSuchFieldException ignored) {
        // continua
      }
    }
    return false;
  }

  /** true se o modificador static está presente — sanity em helpers static-puros. */
  public static boolean isStatic(Class<?> cls, String name, Class<?>[] paramTypes) {
    return Modifier.isStatic(findMethod(cls, name, paramTypes).getModifiers());
  }
}
